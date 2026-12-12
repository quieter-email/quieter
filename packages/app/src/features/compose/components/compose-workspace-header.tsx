import { Cancel01Icon } from "@hugeicons/core-free-icons";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { ComponentProps } from "react";

export const ComposeSaveStatus = ({
  saveStatus,
}: {
  saveStatus?: ComposeDraftState["saveStatus"];
}) => (
  <output className="shrink-0">
    <Text as="span" size="micro" tone="muted">
      {saveStatus === "saving"
        ? "Saving…"
        : saveStatus === "saved" && "Draft saved"}
    </Text>
  </output>
);

export const ComposeWorkspaceHeader = ({
  children,
  closeAction,
  saveStatus,
  ...props
}: Pick<
  ComponentProps<typeof MailSubviewHeader>,
  "children" | "closeAction" | "onOpenSidebar"
> & {
  saveStatus?: ComposeDraftState["saveStatus"];
}) => (
  <MailSubviewHeader
    compactActions
    className="min-h-14 ps-4 pe-3 sm:ps-5.5 sm:pe-5"
    title="New message"
    titleAccessory={<ComposeSaveStatus saveStatus={saveStatus} />}
    titleSize="body"
    {...props}
  >
    {children}
    {closeAction ? (
      <IconButtonTooltip label={closeAction.label}>
        <Button
          aria-label={closeAction.label}
          disabled={closeAction.disabled}
          onClick={() => {
            closeAction.onClick();
          }}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <Icon aria-hidden icon={Cancel01Icon} />
        </Button>
      </IconButtonTooltip>
    ) : null}
  </MailSubviewHeader>
);
