import { Avatar } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";

import type { MobileClient } from "./data";

const pictureLifetime = 60_000;

type ProfileAvatarProps = Omit<ComponentProps<typeof Avatar>, "uri"> & {
  client: MobileClient;
  mailboxId?: string;
  pictureId?: string | null;
};

const UploadedAvatar = ({
  client,
  mailboxId,
  pictureId,
  ...props
}: ProfileAvatarProps & { pictureId: string }) => {
  const picture = useQuery(
    client.orpc.profilePictures.read.queryOptions({
      gcTime: pictureLifetime,
      input: { id: pictureId },
      meta: { clearOnAccessLoss: true },
      queryKey: ["profile-picture", mailboxId ?? null, pictureId],
      staleTime: pictureLifetime,
    })
  );
  return (
    <Avatar
      {...props}
      uri={picture.isSuccess ? (picture.data ?? undefined) : undefined}
    />
  );
};

export const ProfileAvatar = ({
  client,
  mailboxId,
  pictureId,
  ...props
}: ProfileAvatarProps) => {
  if (!pictureId || props.muted) {
    return <Avatar {...props} />;
  }
  return (
    <UploadedAvatar
      {...props}
      key={pictureId}
      client={client}
      mailboxId={mailboxId}
      pictureId={pictureId}
    />
  );
};
