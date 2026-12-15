"use client";

import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { useState } from "react";

import { cn } from "../../lib/cn";
import { useColorMode } from "./color-mode";

const senderAvatarVariants = cva(
  "relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg font-medium text-muted-fg",
  {
    defaultVariants: { size: "default" },
    variants: {
      size: {
        default: "size-9 text-body",
        rail: "size-7.5 rounded-md bg-fg text-body-lg font-semibold text-bg",
        sm: "size-8 text-body-sm",
        xs: "size-6.5 rounded-sm text-micro",
      },
    },
  }
);

const fallbackTones = [
  "bg-q-blue/30 text-q-blue-fg dark:bg-q-blue/15",
  "bg-q-orange/30 text-q-orange-fg dark:bg-q-orange/15",
  "bg-q-green/30 text-q-green-fg dark:bg-q-green/15",
  "bg-q-purple/30 text-q-purple-fg dark:bg-q-purple/15",
  "bg-q-pink/30 text-q-pink-fg dark:bg-q-pink/15",
  "bg-q-gray/30 text-q-gray-fg dark:bg-q-gray/15",
];

type SenderAvatarProps = VariantProps<typeof senderAvatarVariants> & {
  allowExternalImages?: boolean;
  avatarUrlLight?: string;
  avatarUrlDark?: string;
  fallbackLabel: string;
  className?: string;
};

type AvatarStatus = "error" | "loaded";

const getAllowedAvatarUrl = (
  url: string | undefined,
  allowExternalImages: boolean
) => {
  const allowed =
    url !== undefined &&
    (url.startsWith("data:image/svg+xml,") ||
      url.startsWith("data:image/jpeg;base64,") ||
      url.startsWith("blob:") ||
      (allowExternalImages && url.startsWith("https://")));
  return allowed ? url : undefined;
};

export const SenderAvatar = ({
  allowExternalImages = false,
  avatarUrlDark,
  avatarUrlLight,
  className,
  fallbackLabel,
  size = "default",
}: SenderAvatarProps) => {
  const { colorMode } = useColorMode();
  const [avatarStatusByUrl, setAvatarStatusByUrl] = useState<
    Record<string, AvatarStatus>
  >({});
  const darkUrl = getAllowedAvatarUrl(avatarUrlDark, allowExternalImages);
  const lightUrl = getAllowedAvatarUrl(avatarUrlLight, allowExternalImages);
  const activeAvatarUrl =
    colorMode === "dark" ? (darkUrl ?? lightUrl) : (lightUrl ?? darkUrl);
  const activeAvatarStatus = activeAvatarUrl
    ? avatarStatusByUrl[activeAvatarUrl]
    : undefined;
  const canRenderAvatar = !!activeAvatarUrl && activeAvatarStatus !== "error";
  const showFallback = !activeAvatarUrl || activeAvatarStatus !== "loaded";
  let toneIndex = 0;
  for (const letter of fallbackLabel) {
    toneIndex =
      (toneIndex * 31 + (letter.codePointAt(0) ?? 0)) % fallbackTones.length;
  }

  const updateAvatarStatus = (url: string, status: AvatarStatus) => {
    setAvatarStatusByUrl((current) =>
      current[url] === status ? current : { ...current, [url]: status }
    );
  };

  return (
    <div
      className={cn(
        senderAvatarVariants({ size }),
        showFallback && size !== "rail" && fallbackTones[toneIndex],
        className
      )}
    >
      {showFallback && <span aria-hidden>{fallbackLabel}</span>}

      {canRenderAvatar && activeAvatarUrl ? (
        <img
          alt=""
          aria-hidden="true"
          className={cn("absolute inset-0 size-full object-cover", {
            "opacity-0": showFallback,
          })}
          key={activeAvatarUrl}
          onError={() => {
            updateAvatarStatus(activeAvatarUrl, "error");
          }}
          onLoad={() => {
            updateAvatarStatus(activeAvatarUrl, "loaded");
          }}
          // Server-rendered images can finish loading before hydration, when
          // React no longer sees their load event.
          ref={(image) => {
            if (image?.complete === true && image.naturalWidth > 0) {
              updateAvatarStatus(activeAvatarUrl, "loaded");
            }
          }}
          src={activeAvatarUrl}
        />
      ) : null}
    </div>
  );
};
