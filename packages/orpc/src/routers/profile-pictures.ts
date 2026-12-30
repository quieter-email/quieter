import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { DatabaseTransaction } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import {
  mailbox,
  mailObjectCleanup,
  member,
  profilePicture,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import {
  PROFILE_PICTURE_SIZE,
  PROFILE_PICTURE_MAX_BYTES,
} from "@quieter/mail/sender-avatar";
import { and, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { assertRateLimit } from "../abuse-protection";
import { getAuthorizedManagedMailbox } from "../mailbox/access";
import { LOCAL_MAIL_BUCKET } from "../managed-mail/local-storage";
import {
  readMailObject,
  writeRawMailObject,
} from "../managed-mail/messages/raw-object";
import { assertOrganizationManager } from "../organization/divisions";
import { browserSessionProcedure, mailboxIdSchema } from "./base";

const pictureProcedure = browserSessionProcedure.use(
  async ({ context, next }) => {
    context.resHeaders?.set("Cache-Control", "private, no-store");
    return await next();
  }
);

const pictureTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("account") }),
  z.object({ kind: z.literal("mailbox"), mailboxId: mailboxIdSchema }),
  z.object({
    kind: z.literal("team"),
    organizationId: z.string().trim().min(1),
  }),
]);

const lockPictureMembership = async (
  tx: DatabaseTransaction,
  organizationId: string,
  userId: string
) => {
  const [membership] = await tx
    .select({ id: member.id })
    .from(member)
    .where(
      and(eq(member.organizationId, organizationId), eq(member.userId, userId))
    )
    .for("share");
  if (membership === undefined) {
    throw new ORPCError("NOT_FOUND", {
      message: "Picture settings not found.",
    });
  }
};

const authorizeMailboxPicture = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  userId: string
) => {
  const [owned] = await tx
    .select({ id: mailbox.id })
    .from(mailbox)
    .where(
      and(
        eq(mailbox.id, mailboxId),
        eq(mailbox.provider, "gmail"),
        eq(mailbox.ownerUserId, userId)
      )
    )
    .for("share");
  if (owned !== undefined) {
    return userId;
  }
  const [managed] = await tx
    .select({ organizationId: mailbox.organizationId })
    .from(mailbox)
    .where(and(eq(mailbox.id, mailboxId), eq(mailbox.provider, "managed")));
  if (!managed?.organizationId) {
    throw new ORPCError("NOT_FOUND", {
      message: "Picture settings not found.",
    });
  }
  await lockOrganizationMailboxAccess(tx, managed.organizationId, "shared");
  await lockPictureMembership(tx, managed.organizationId, userId);
  const authorized = await getAuthorizedManagedMailbox(
    { mailboxId, requiredRoles: ["manager"], userId },
    tx
  );
  return authorized.ownerUserId;
};

const authorizeTarget = async (
  tx: DatabaseTransaction,
  target: z.infer<typeof pictureTarget>,
  userId: string
) => {
  switch (target.kind) {
    case "account": {
      return { id: userId, key: "userId" } as const;
    }
    case "mailbox": {
      await authorizeMailboxPicture(tx, target.mailboxId, userId);
      return { id: target.mailboxId, key: "mailboxId" } as const;
    }
    case "team": {
      await lockPictureMembership(tx, target.organizationId, userId);
      await assertOrganizationManager(
        { organizationId: target.organizationId, userId },
        tx
      );
      return { id: target.organizationId, key: "organizationId" } as const;
    }
    default: {
      return target satisfies never;
    }
  }
};

const encodePicture = async (jpeg: string) => {
  const codec = await import("jpeg-js");
  const bytes = Buffer.from(jpeg, "base64");
  const invalid = new ORPCError("BAD_REQUEST", {
    message: "Couldn’t open this image. Choose a different picture.",
  });
  if (bytes.length > PROFILE_PICTURE_MAX_BYTES) {
    throw invalid;
  }
  let image;
  try {
    image = codec.default.decode(bytes, {
      maxMemoryUsageInMB: 2,
      maxResolutionInMP: PROFILE_PICTURE_SIZE ** 2 / 1_000_000,
      tolerantDecoding: false,
    });
  } catch {
    throw invalid;
  }
  const { width, height, data } = image;
  if (width !== PROFILE_PICTURE_SIZE || height !== PROFILE_PICTURE_SIZE) {
    throw invalid;
  }
  const encoded = codec.default.encode({ data, height, width }, 85);
  if (encoded.data.length > PROFILE_PICTURE_MAX_BYTES) {
    throw invalid;
  }
  return encoded.data;
};

export const profilePicturesRouter = {
  list: pictureProcedure
    .route({ method: "GET" })
    .handler(async ({ context }) => {
      const [[account], teams] = await Promise.all([
        context.db
          .select({ id: profilePicture.id })
          .from(profilePicture)
          .where(eq(profilePicture.userId, context.userId)),
        context.db
          .select({
            organizationId: member.organizationId,
            pictureId: profilePicture.id,
            solo: sql<boolean>`not exists (
              select 1 from ${member} as other
              where other."organizationId" = ${member.organizationId}
              and other."userId" <> ${member.userId}
            )`,
          })
          .from(member)
          .leftJoin(
            profilePicture,
            eq(profilePicture.organizationId, member.organizationId)
          )
          .where(eq(member.userId, context.userId)),
      ]);
      return { accountPictureId: account?.id ?? null, teams };
    }),
  mailbox: pictureProcedure
    .route({ method: "GET" })
    .input(z.object({ mailboxId: mailboxIdSchema }))
    .handler(
      async ({ context, input }) =>
        await context.db.transaction(async (tx) => {
          const ownerId = await authorizeMailboxPicture(
            tx,
            input.mailboxId,
            context.userId
          );
          const pictures = await tx
            .select({
              id: profilePicture.id,
              mailboxId: profilePicture.mailboxId,
            })
            .from(profilePicture)
            .where(
              or(
                eq(profilePicture.mailboxId, input.mailboxId),
                ownerId === null
                  ? undefined
                  : eq(profilePicture.userId, ownerId)
              )
            );
          return {
            accountPictureId:
              pictures.find((picture) => picture.mailboxId === null)?.id ??
              null,
            pictureId:
              pictures.find((picture) => picture.mailboxId === input.mailboxId)
                ?.id ?? null,
          };
        })
    ),
  read: pictureProcedure
    .input(z.object({ id: z.uuid() }))
    .handler(async ({ context, input }) => {
      await assertRateLimit({
        key: `profile-picture-read:${context.userId}`,
        limit: 10_000,
        windowMs: 86_400_000,
      });
      const [picture] = await context.db
        .select({
          bucket: mailObjectCleanup.bucket,
          key: mailObjectCleanup.key,
        })
        .from(profilePicture)
        .innerJoin(
          mailObjectCleanup,
          eq(mailObjectCleanup.id, profilePicture.objectId)
        )
        .leftJoin(
          member,
          and(
            eq(member.organizationId, profilePicture.organizationId),
            eq(member.userId, context.userId)
          )
        )
        .where(
          and(
            eq(profilePicture.id, input.id),
            or(isNull(profilePicture.organizationId), isNotNull(member.id))
          )
        );
      if (picture === undefined) {
        return null;
      }
      const bytes = await readMailObject(
        { ...picture, provider: "r2" },
        {
          kind: "bounded",
          maxBytes: PROFILE_PICTURE_MAX_BYTES,
        }
      );
      return `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}`;
    }),
  set: pictureProcedure
    .input(
      z.object({
        jpeg: z
          .base64()
          .min(1)
          .max(Math.ceil(PROFILE_PICTURE_MAX_BYTES / 3) * 4)
          .nullable(),
        target: pictureTarget,
      })
    )
    .handler(async ({ context, input }) => {
      const { db, userId } = context;
      const { jpeg, target } = input;
      if (jpeg === null) {
        return await db.transaction(async (tx) => {
          const { key, id } = await authorizeTarget(tx, target, userId);
          await tx.delete(profilePicture).where(eq(profilePicture[key], id));
          return { pictureId: null };
        });
      }

      // Check permissions before processing the file, then recheck after R2 I/O.
      await db.transaction(
        async (tx) => await authorizeTarget(tx, target, userId)
      );
      await assertRateLimit({
        key: `profile-picture:${userId}`,
        limit: 20,
        message: "You changed pictures many times. Try again in an hour.",
        windowMs: 3_600_000,
      });
      const data = await encodePicture(jpeg);
      const bucket =
        serverEnv.QUIETER_DEPLOYMENT_ENV === "local"
          ? LOCAL_MAIL_BUCKET
          : serverEnv.R2_BUCKET;
      if (!bucket) {
        throw new Error("Profile picture storage is unavailable.");
      }
      const objectId = randomUUID();
      const object = {
        bucket,
        key: `profile-pictures/${objectId}.jpg`,
        provider: "r2" as const,
      };
      const createdAt = new Date();
      const notBefore = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000);
      await db
        .insert(mailObjectCleanup)
        .values({ ...object, createdAt, id: objectId, notBefore });
      await writeRawMailObject(object, data, "image/jpeg");

      return await db.transaction(async (tx) => {
        const { key, id } = await authorizeTarget(tx, target, userId);
        // Park the job until the picture is replaced or deleted, including by cascade.
        const [marker] = await tx
          .update(mailObjectCleanup)
          .set({ notBefore: sql`'infinity'::timestamp` })
          .where(
            and(
              eq(mailObjectCleanup.id, objectId),
              eq(mailObjectCleanup.notBefore, notBefore),
              gt(
                mailObjectCleanup.notBefore,
                sql`timezone('UTC', clock_timestamp())`
              )
            )
          )
          .returning({ id: mailObjectCleanup.id });
        if (marker === undefined) {
          throw new Error("The staged picture expired before publication.");
        }
        const [picture] = await tx
          .insert(profilePicture)
          .values({ id: randomUUID(), [key]: id, objectId })
          .onConflictDoUpdate({
            set: { objectId },
            target: profilePicture[key],
          })
          .returning({ id: profilePicture.id });
        return { pictureId: picture.id };
      });
    }),
};
