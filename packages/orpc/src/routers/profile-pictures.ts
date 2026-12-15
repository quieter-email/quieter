import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { DatabaseTransaction } from "@quieter/database/client";
import { lockOrganizationMailboxAccess } from "@quieter/database/mailbox-access-lock";
import { mailbox, member, profilePicture } from "@quieter/database/schema";
import { PROFILE_PICTURE_SIZE } from "@quieter/mail/sender-avatar";
import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import { getAuthorizedManagedMailbox } from "../mailbox/access";
import { assertOrganizationManager } from "../organization/divisions";
import { browserSessionProcedure, mailboxIdSchema } from "./base";

const pictureProcedure = browserSessionProcedure.use(
  async ({ context, next }) => {
    context.resHeaders?.set("Cache-Control", "private, no-store");
    return await next();
  }
);

const rgbaBytes = PROFILE_PICTURE_SIZE * PROFILE_PICTURE_SIZE * 4;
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

const encodePicture = async (pixels: string) => {
  const jpeg = await import("jpeg-js");
  const { data } = jpeg.default.encode(
    {
      data: Buffer.from(pixels, "base64"),
      height: PROFILE_PICTURE_SIZE,
      width: PROFILE_PICTURE_SIZE,
    },
    85
  );
  return `data:image/jpeg;base64,${data.toString("base64")}`;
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
      const [picture] = await context.db
        .select({ image: profilePicture.image })
        .from(profilePicture)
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
      return picture?.image ?? null;
    }),
  set: pictureProcedure
    .input(
      z.object({
        pixels: z
          .string()
          .length((rgbaBytes * 4) / 3)
          .regex(/^[A-Za-z0-9+/]+$/u)
          .nullable(),
        target: pictureTarget,
      })
    )
    .handler(
      async ({ context, input }) =>
        await context.db.transaction(async (tx) => {
          const { key, id } = await authorizeTarget(
            tx,
            input.target,
            context.userId
          );
          if (input.pixels === null) {
            await tx.delete(profilePicture).where(eq(profilePicture[key], id));
            return { pictureId: null };
          }
          const image = await encodePicture(input.pixels);
          const [picture] = await tx
            .insert(profilePicture)
            .values({ id: randomUUID(), image, [key]: id })
            .onConflictDoUpdate({ set: { image }, target: profilePicture[key] })
            .returning({ id: profilePicture.id });
          return { pictureId: picture.id };
        })
    ),
};
