import type { RouterOutputs } from "@quieter/orpc";
import { Text } from "@quieter/ui/text";

type HeldSend = NonNullable<RouterOutputs["mail"]["getHeldSend"]>;

const heldMessages = {
  accepted: "Message sent. Check delivery to close this draft.",
  canceled: "Sending canceled. Return to your draft to keep editing.",
  dispatching: "Message sent.",
  failed: "Sending failed. Return to your draft to try again.",
  held: "Message sent.",
  preparing: "Preparing to send…",
  uncertain: "Confirming delivery. Check Sent before sending another copy.",
} satisfies Record<HeldSend["status"], string>;

export const HeldSendNotice = ({
  held,
  isError = false,
}: {
  held: HeldSend | null | undefined;
  isError?: boolean;
}) => {
  if (isError) {
    return (
      <Text as="div" aria-live="polite" size="sm" tone="muted">
        Could not check delivery status. Use Check delivery to try again.
      </Text>
    );
  }
  if (held === undefined || held === null) {
    return (
      <Text as="div" aria-live="polite" size="sm" tone="muted">
        {held === null
          ? "Use Check delivery to confirm whether this message was sent."
          : "Checking on your message…"}
      </Text>
    );
  }
  const message =
    held.errorMessage ??
    (held.status === "canceled" && held.draftId === null
      ? "Sending canceled. Returning your message to Drafts…"
      : heldMessages[held.status]);
  return (
    <Text as="div" aria-live="polite" size="sm" tone="muted">
      {message}
    </Text>
  );
};
