"use client";

import { Copy01Icon } from "@hugeicons/core-free-icons";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button } from "@quieter/ui/button";
import type { ButtonProps } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { toast } from "@quieter/ui/toast";

import { useVerificationCodeClock } from "../use-thread-verification-codes";
import type { VerificationCode } from "../use-thread-verification-codes";

export const CopyVerificationCode = ({
  verificationCode,
  size = "compact",
}: {
  verificationCode: VerificationCode;
  size?: ButtonProps["size"];
}) => {
  const now = useVerificationCodeClock([verificationCode]);
  const { code, expiresAt } = verificationCode;
  if (new Date(expiresAt).getTime() <= now) {
    return null;
  }
  const copyCode = async () => {
    if (new Date(expiresAt).getTime() <= Date.now()) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Code copied.");
    } catch (error) {
      toastError(error, {
        boundary: "verification-code-copy",
        fallback: "Could not copy code.",
      });
    }
  };

  return (
    <Button
      aria-label={`Copy verification code ${code}`}
      className="pointer-events-auto relative z-20"
      data-verification-code-copy
      onClick={(event) => {
        event.stopPropagation();
        void copyCode();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      size={size}
      type="button"
      variant="secondary"
    >
      <code className="font-mono">{code}</code>
      <Icon aria-hidden size={12} icon={Copy01Icon} />
    </Button>
  );
};
