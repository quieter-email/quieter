"use client";

import { orpc } from "@quieter/app/lib/orpc";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";

type AvatarProps = ComponentProps<typeof SenderAvatar>;

const UploadedAvatar = ({
  pictureId,
  ...props
}: AvatarProps & { pictureId: string }) => {
  const picture = useQuery({
    ...orpc.profilePictures.read.queryOptions({ input: { id: pictureId } }),
    meta: { clearOnAccessLoss: true },
    staleTime: 60_000,
  });
  if (!picture.data && !picture.isPending) {
    return <SenderAvatar {...props} />;
  }
  return (
    <SenderAvatar
      {...props}
      avatarUrlDark={picture.data ?? undefined}
      avatarUrlLight={picture.data ?? undefined}
    />
  );
};

export const ProfileAvatar = ({
  pictureId,
  ...props
}: AvatarProps & { pictureId?: string | null }) =>
  pictureId ? (
    <UploadedAvatar {...props} pictureId={pictureId} />
  ) : (
    <SenderAvatar {...props} />
  );
