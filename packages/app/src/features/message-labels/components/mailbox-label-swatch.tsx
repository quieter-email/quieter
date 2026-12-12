"use client";

import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import { ColorSwatch } from "@quieter/ui/color-swatch";

export const MailboxLabelSwatch = ({
  color,
  kind = "label",
}: {
  color: MailboxLabelColor | null;
  kind?: "label" | "group" | "dot";
}) => (
  <ColorSwatch
    color={
      color?.startsWith("#") === true ? color : `var(--q-${color ?? "gray"})`
    }
    shape={kind === "label" ? "square" : "circle"}
    size={kind === "dot" ? "xs" : "md"}
  />
);
