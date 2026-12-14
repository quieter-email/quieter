"use client";

import { ORPCError } from "@orpc/client";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { Button } from "@quieter/ui/button";
import { Text } from "@quieter/ui/text";
import { AnimatePresence } from "motion/react";

export const actionAccessLost = (error: unknown) => {
  if (!(error instanceof ORPCError)) {
    return false;
  }
  return error.status === 401 || error.status === 403 || error.status === 404;
};

export const ActionNotice = ({
  message,
  onRetry,
  pending,
}: {
  message: string | null;
  onRetry?: () => void;
  pending?: boolean;
}) => (
  <AnimatePresence initial={false}>
    {message && (
      <MailLayoutRegion>
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-2">
          <output>
            <Text as="span" size="sm" tone="muted">
              {message}
            </Text>
          </output>
          {onRetry && (
            <Button
              onClick={onRetry}
              pending={pending}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
            </Button>
          )}
        </div>
      </MailLayoutRegion>
    )}
  </AnimatePresence>
);
