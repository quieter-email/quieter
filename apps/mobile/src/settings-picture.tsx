import {
  PROFILE_PICTURE_MAX_BYTES,
  PROFILE_PICTURE_MAX_INPUT_BYTES,
  PROFILE_PICTURE_MAX_PIXELS,
  PROFILE_PICTURE_SIZE,
  PROFILE_PICTURE_TYPES,
} from "@quieter/mail/profile-picture";
import type { RouterInputs } from "@quieter/orpc-client";
import {
  skipToken,
  useIsMutating,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import type { ImageManipulatorContext, ImageRef } from "expo-image-manipulator";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useEffect, useRef } from "react";
import { Alert, Image } from "react-native";

import type { MobileClient } from "./data";
import { ProfileAvatar } from "./profile-avatar";
import { mailErrorMessage } from "./reader-error";
import {
  SettingsGroup,
  SettingsRow,
  SettingsStatus,
} from "./settings-components";

type PictureTarget = RouterInputs["profilePictures"]["set"]["target"];

class PictureError extends Error {
  override name = "PictureError";
}

const pickPicture = async () => {
  const picked = await getDocumentAsync({
    copyToCacheDirectory: true,
    type: PROFILE_PICTURE_TYPES,
  });
  if (picked.canceled) {
    return null;
  }
  const [asset] = picked.assets;
  if (!asset?.uri.startsWith(Paths.cache.uri)) {
    throw new PictureError("Could not open this picture. Please try again.");
  }
  const source = new File(asset.uri);
  let context: ImageManipulatorContext | undefined;
  let image: ImageRef | undefined;
  let output: File | undefined;
  try {
    if (!PROFILE_PICTURE_TYPES.includes(asset.mimeType ?? source.type)) {
      throw new PictureError("Choose a JPG, PNG or WebP image.");
    }
    if (source.size > PROFILE_PICTURE_MAX_INPUT_BYTES) {
      throw new PictureError("Choose a picture up to 20 MB.");
    }
    const size = await Image.getSize(source.uri);
    if (size.width * size.height > PROFILE_PICTURE_MAX_PIXELS) {
      throw new PictureError("Choose a picture of 50 megapixels or less.");
    }
    // Downsample during decoding, then crop the actual oriented dimensions.
    context = ImageManipulator.manipulate(source.uri, {
      maxHeight: 1024,
      maxWidth: 1024,
    });
    const original = await context.renderAsync();
    const { height, width } = original;
    original.release();
    const side = Math.min(width, height);
    image = await context
      .crop({
        height: side,
        originX: Math.floor((width - side) / 2),
        originY: Math.floor((height - side) / 2),
        width: side,
      })
      .resize({ height: PROFILE_PICTURE_SIZE, width: PROFILE_PICTURE_SIZE })
      .renderAsync();
    const saved = await image.saveAsync({
      compress: 0.92,
      format: SaveFormat.JPEG,
    });
    output = new File(saved.uri);
    if (!output.size || output.size > PROFILE_PICTURE_MAX_BYTES) {
      throw new PictureError(
        "Could not compress this image. Choose a different picture."
      );
    }
    return await output.base64();
  } finally {
    image?.release();
    context?.release();
    if (output?.exists === true) {
      output.delete();
    }
    if (source.exists) {
      source.delete();
    }
  }
};

export const PictureSettings = ({
  client,
  name,
  target,
}: {
  client: MobileClient;
  name: string;
  target: PictureTarget;
}) => {
  const { orpc, queryClient } = client;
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
  let pictureId: string | null | undefined = profiles.data?.accountPictureId;
  let inherited: string | null | undefined;
  let title = "Profile picture";
  let subtitle =
    "People who receive your mail in Quieter can see this picture.";
  if (target.kind === "team") {
    const team = profiles.data?.teams.find(
      (item) => item.organizationId === target.organizationId
    );
    pictureId = team?.pictureId;
    inherited = team?.solo === true ? profiles.data?.accountPictureId : null;
    title = "Team picture";
    subtitle = "Team members see this picture in the team picker.";
  } else if (target.kind === "mailbox") {
    pictureId = mailbox.data?.pictureId;
    inherited = mailbox.data?.accountPictureId;
    title = "Mailbox picture";
    subtitle =
      "People who receive mail from this address in Quieter can see this picture.";
  }
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const mutationKey = ["profile-picture", target];
  const saving = useIsMutating({ mutationKey }) > 0;
  const update = useMutation({
    mutationFn: async (action: "pick" | "remove") => {
      const jpeg = action === "pick" ? await pickPicture() : null;
      if ((jpeg === null && action === "pick") || !active.current) {
        return null;
      }
      return await client.rpc.profilePictures.set({ jpeg, target });
    },
    mutationKey,
    networkMode: "always",
    onError: (error) => {
      if (active.current) {
        Alert.alert(
          error instanceof PictureError
            ? error.message
            : mailErrorMessage(
                error,
                "Could not save your picture. Please try again."
              )
        );
      }
    },
    onSuccess: async (result) => {
      if (!result) {
        return;
      }
      const keys = [
        ["profile-picture"],
        orpc.profilePictures.list.key(),
        orpc.profilePictures.mailbox.key(),
        orpc.mail.listMailboxes.key(),
      ];
      if (target.kind !== "team" && result.pictureId !== pictureId) {
        keys.push(["mail"]);
      }
      await Promise.all(
        keys.map(async (queryKey) => {
          await queryClient.invalidateQueries({ queryKey });
        })
      );
    },
  });
  if (!query.isSuccess) {
    return (
      <SettingsStatus
        busy={query.isPending}
        title={query.isPending ? "Loading picture" : "Could not load picture"}
        retry={
          query.isError
            ? () => {
                void query.refetch();
              }
            : undefined
        }
      />
    );
  }
  const changeLabel = pictureId ? "Change picture" : "Upload picture";
  return (
    <SettingsGroup title={title}>
      <SettingsRow
        avatar={
          <ProfileAvatar
            client={client}
            label={name}
            muted={false}
            size={38}
            mailboxId={target.kind === "mailbox" ? target.mailboxId : undefined}
            pictureId={pictureId ?? inherited}
          />
        }
        label={saving ? "Updating picture…" : changeLabel}
        subtitle={subtitle}
        disabled={saving}
        onPress={() => {
          update.mutate("pick");
        }}
      />
      {pictureId && (
        <SettingsRow
          danger
          disabled={saving}
          label="Remove picture"
          onPress={() => {
            Alert.alert(
              "Remove picture?",
              inherited ? "Your account picture will appear instead." : name,
              [
                { style: "cancel", text: "Cancel" },
                {
                  onPress: () => {
                    update.mutate("remove");
                  },
                  style: "destructive",
                  text: "Remove",
                },
              ]
            );
          }}
        />
      )}
    </SettingsGroup>
  );
};
