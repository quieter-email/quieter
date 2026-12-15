"use client";

import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import {
  PROFILE_PICTURE_SIZE as pictureSize,
  PROFILE_PICTURE_MAX_BYTES,
  PROFILE_PICTURE_MAX_INPUT_BYTES,
  PROFILE_PICTURE_MAX_PIXELS,
  PROFILE_PICTURE_TYPES as pictureTypes,
} from "@quieter/mail/profile-picture";
import type { RouterInputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import {
  reorderLayoutTransition,
  reorderTransition,
} from "@quieter/ui/reorder-motion";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AnimatePresence,
  domMax,
  LazyMotion,
  m,
  useReducedMotion,
} from "motion/react";
import { useRef } from "react";

import { getSenderInitials } from "../../../components/mail-sender-avatar";
import { ProfileAvatar } from "../../../components/profile-avatar";
import { SettingsInsetFieldRow, SettingsRowText } from "./settings-layout";

// Animate the actual row height so rewrapping the description also moves the following settings.
const followRowHeight = (row: HTMLDivElement) => {
  const observer = new ResizeObserver(([entry]) => {
    const height = entry?.borderBoxSize[0]?.blockSize;
    if (height !== undefined && row.parentElement) {
      row.parentElement.style.height = `${height}px`;
    }
  });
  observer.observe(row);
  return () => {
    observer.disconnect();
  };
};

const compressPicture = async (file: File) => {
  if (file.size > PROFILE_PICTURE_MAX_INPUT_BYTES) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This picture is too large. Choose an image up to 20 MB.",
    });
  }
  if (!pictureTypes.includes(file.type)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a JPG, PNG or WebP image.",
    });
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new ORPCError("BAD_REQUEST", {
      message: "Couldn’t open this image. Choose a different picture.",
    });
  });
  try {
    if (image.width * image.height > PROFILE_PICTURE_MAX_PIXELS) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Choose a picture with a resolution of 50 megapixels or less.",
      });
    }
    const canvas = document.createElement("canvas");
    canvas.width = pictureSize;
    canvas.height = pictureSize;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not create a canvas for the profile picture.");
    }
    const side = Math.min(image.width, image.height);
    context.fillStyle = "white";
    context.fillRect(0, 0, pictureSize, pictureSize);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      pictureSize,
      pictureSize
    );
    const prefix = "data:image/jpeg;base64,";
    for (const quality of [0.92, 0.8]) {
      const url = canvas.toDataURL("image/jpeg", quality);
      if (!url.startsWith(prefix)) {
        continue;
      }
      const jpeg = url.slice(prefix.length);
      if (atob(jpeg).length <= PROFILE_PICTURE_MAX_BYTES) {
        return jpeg;
      }
    }
    throw new ORPCError("BAD_REQUEST", {
      message: "Couldn’t compress this image. Choose a different picture.",
    });
  } finally {
    image.close();
  }
};

export const PictureSettingsRow = ({
  name,
  target,
}: {
  name: string;
  target: RouterInputs["profilePictures"]["set"]["target"];
}) => {
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLButtonElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const reducedMotion = useReducedMotion();
  const queryClient = useQueryClient();
  const profiles = useQuery(
    orpc.profilePictures.list.queryOptions({
      enabled: target.kind !== "mailbox",
    })
  );
  const mailbox = useQuery(
    orpc.profilePictures.mailbox.queryOptions({
      input:
        target.kind === "mailbox" ? { mailboxId: target.mailboxId } : skipToken,
    })
  );
  const query = target.kind === "mailbox" ? mailbox : profiles;
  let inheritedPictureId: string | null | undefined;
  let title = "Profile picture";
  let description =
    "People who receive your mail in Quieter can see this picture.";
  let pictureId: string | null | undefined = profiles.data?.accountPictureId;
  if (target.kind === "mailbox") {
    title = "Mailbox picture";
    pictureId = mailbox.data?.pictureId;
    inheritedPictureId = mailbox.data?.accountPictureId;
    description = inheritedPictureId
      ? "A mailbox picture replaces the account picture for mail from this address in Quieter."
      : "People who receive mail from this address in Quieter can see this picture.";
  } else if (target.kind === "team") {
    const team = profiles.data?.teams.find(
      (entry) => entry.organizationId === target.organizationId
    );
    pictureId = team?.pictureId;
    inheritedPictureId =
      team?.solo === true ? profiles.data?.accountPictureId : null;
    title = "Team picture";
    description = inheritedPictureId
      ? "A team picture replaces your account picture in the Console team picker."
      : "Team members see this picture in the Console team picker.";
  }

  const update = useMutation({
    mutationFn: async (file: File | null) =>
      await rpc.profilePictures.set({
        jpeg: file ? await compressPicture(file) : null,
        target,
      }),
    mutationKey: ["profile-picture", target],
    onError: (error) => {
      toastError(error, { boundary: "profile-picture" });
    },
    onSuccess: async ({ pictureId: nextId }) => {
      if (nextId === null && remove.current === document.activeElement) {
        upload.current?.focus({ preventScroll: true });
      }
      if (target.kind !== "team" && nextId !== pictureId) {
        void queryClient.invalidateQueries({
          predicate: ({ queryKey: [scope] }) =>
            scope === "messages" ||
            scope === "message-thread" ||
            scope === "mail-retained-conversation",
        });
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: orpc.profilePictures.read.key(),
        }),
        queryClient.invalidateQueries({
          queryKey: orpc.profilePictures.list.key(),
        }),
        queryClient.invalidateQueries({
          queryKey: orpc.profilePictures.mailbox.key(),
        }),
        queryClient.invalidateQueries({ queryKey: getMailboxesQueryKey() }),
      ]);
    },
  });

  return (
    <LazyMotion features={domMax}>
      {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Only the measured row height should transition. */}
      <div className="overflow-clip transition-[height] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none">
        <div ref={followRowHeight}>
          <SettingsInsetFieldRow>
            <m.div
              className="flex min-w-0 items-center gap-3"
              layout={reducedMotion === true ? false : "position"}
              transition={reorderLayoutTransition}
            >
              <ProfileAvatar
                fallbackLabel={getSenderInitials(name)}
                pictureId={pictureId ?? inheritedPictureId}
              />
              <SettingsRowText title={title}>
                {query.isError ? "Couldn’t load the picture." : description}
              </SettingsRowText>
            </m.div>
            <div className="flex shrink-0 items-center">
              <input
                accept={pictureTypes.join(",")}
                aria-label={title}
                className="hidden"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) {
                    update.mutate(file);
                  }
                }}
                ref={input}
                type="file"
              />
              {query.isError ? (
                <Button
                  onClick={() => void query.refetch()}
                  variant="secondary"
                >
                  Try again
                </Button>
              ) : (
                <Button
                  disabled={query.isPending || update.isPending}
                  focusableWhenDisabled
                  onClick={() => {
                    input.current?.click();
                  }}
                  pending={update.isPending && update.variables !== null}
                  ref={upload}
                  variant="secondary"
                >
                  {pictureId ? "Change picture" : "Upload picture"}
                </Button>
              )}
              <AnimatePresence initial={false}>
                {!query.isError && pictureId && (
                  <m.div
                    key="remove"
                    className="overflow-clip focus-within:overflow-visible"
                    initial={{ opacity: 0, width: 0 }}
                    animate={{ opacity: 1, width: "auto" }}
                    exit={{ opacity: 0, width: 0 }}
                    transition={
                      reducedMotion === true
                        ? { duration: 0 }
                        : reorderTransition
                    }
                  >
                    <div className="flex w-max ps-2">
                      <Button
                        disabled={update.isPending}
                        focusableWhenDisabled
                        onClick={() => {
                          update.mutate(null);
                        }}
                        pending={update.isPending && update.variables === null}
                        ref={remove}
                        variant="destructive"
                      >
                        Remove
                      </Button>
                    </div>
                  </m.div>
                )}
              </AnimatePresence>
            </div>
          </SettingsInsetFieldRow>
        </div>
      </div>
    </LazyMotion>
  );
};
