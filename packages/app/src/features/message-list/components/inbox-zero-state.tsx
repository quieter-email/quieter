import { useState } from "react";

import { InboxZeroArt } from "./inbox-zero-art";

import "./inbox-zero-art.css";

export type InboxZeroVariant = "tray" | "filed";

export const InboxZeroState = () => {
  // oxlint-disable-next-line react/hook-use-state -- Keep the same artwork until mail returns.
  const [variant] = useState<InboxZeroVariant>(() =>
    Math.random() < 0.5 ? "tray" : "filed"
  );
  return (
    <div
      className="flex min-h-full flex-col items-center justify-center px-6 pt-6 pb-18 text-center"
      data-animate=""
      data-inbox-zero-state={variant}
    >
      <InboxZeroArt variant={variant} />
      <div data-inbox-zero-copy>
        <p className="text-body font-medium text-fg">Inbox Zero</p>
        <p className="mt-1 text-body text-muted-fg">Everything is handled.</p>
      </div>
    </div>
  );
};
