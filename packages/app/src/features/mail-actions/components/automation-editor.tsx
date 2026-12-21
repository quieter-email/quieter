"use client";

import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import {
  FullPageDialog,
  FullPageDialogContent,
  FullPageDialogBody,
  FullPageDialogTitle,
} from "@quieter/ui/full-page-dialog";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { createContext, useContext } from "react";
import type { ReactNode, RefObject } from "react";

export const EditorContainer = createContext<
  RefObject<HTMLDivElement | null> | undefined
>(undefined);

export const AutomationEditor = ({
  children,
  description,
  initialFocus,
  onClosed,
  onRequestClose,
  open,
  title,
  pending,
}: {
  children: ReactNode;
  description: string;
  initialFocus?: RefObject<HTMLTextAreaElement | null>;
  onClosed: () => void;
  onRequestClose: () => void;
  open: boolean;
  pending: boolean;
  title: string;
}) => {
  const container = useContext(EditorContainer);
  return (
    <FullPageDialog
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          details.cancel();
          if (!pending) {
            onRequestClose();
          }
        }
      }}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) {
          onClosed();
        }
      }}
    >
      <FullPageDialogContent container={container} initialFocus={initialFocus}>
        <FullPageDialogBody>
          <div
            inert={pending}
            className="@container mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6"
          >
            <div>
              <Button
                className="-ms-2.5"
                disabled={pending}
                onClick={onRequestClose}
                size="sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden icon={ArrowLeft01Icon} />
                Automations
              </Button>
              <div className="mt-6">
                <FullPageDialogTitle>{title}</FullPageDialogTitle>
              </div>
              <Text as="p" className="mt-1" size="sm" tone="muted">
                {description}
              </Text>
            </div>
            {children}
          </div>
        </FullPageDialogBody>
      </FullPageDialogContent>
    </FullPageDialog>
  );
};
