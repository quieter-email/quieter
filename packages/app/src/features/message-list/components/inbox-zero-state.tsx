import { InboxZeroArt } from "./inbox-zero-art";

export const InboxZeroState = () => (
  <div className="flex min-h-full flex-col items-center justify-center px-6 pt-6 pb-18 text-center">
    <InboxZeroArt />
    <p className="text-body font-medium text-fg">Inbox Zero</p>
    <p className="mt-1 text-body text-muted-fg">Everything is handled.</p>
  </div>
);
