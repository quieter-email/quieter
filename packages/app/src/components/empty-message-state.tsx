"use client";

import { VerticalSlot } from "@quieter/app/components/vertical-slot";
import type { ReactNode } from "react";

import { ConversationArt } from "./conversation-art";

const waveDots = Array.from({ length: 20 }, (_, index) => ({
  column: index % 10,
  id: index,
}));

export const EmptyMessageState = ({
  action,
  animationKey,
  illustration,
  description = "Choose a conversation to begin.",
  title = "No conversation open",
}: {
  action?: ReactNode;
  animationKey?: string;
  illustration?: "conversation" | "dots";
  description?: string | null;
  title?: string | null;
}) => (
  <div className="flex flex-1 items-center justify-center">
    <div className="max-w-sm p-8 text-center">
      {illustration === "conversation" ? (
        <ConversationArt />
      ) : (
        <div
          aria-hidden
          key={animationKey}
          className="mx-auto mb-6 grid w-max grid-cols-10 gap-1.5"
        >
          {waveDots.map(({ column, id }) => (
            <span
              className="empty-message-dot inline-block size-1.5 bg-muted-fg opacity-30"
              key={id}
              // oxlint-disable-next-line shadcn/no-inline-styles -- Stagger follows each dot's column.
              style={{ animationDelay: `${(9 - column) * 0.18}s` }}
            />
          ))}
        </div>
      )}
      <VerticalSlot>
        <div>
          {title !== null && title !== undefined && title !== "" ? (
            <p className="text-body font-medium text-fg">{title}</p>
          ) : null}
          {description !== null &&
          description !== undefined &&
          description !== "" ? (
            <p className="mt-1.5 text-body text-muted-fg">{description}</p>
          ) : null}
        </div>
      </VerticalSlot>
      {action === null || action === undefined ? null : (
        <div className="mt-5">{action}</div>
      )}
    </div>
  </div>
);
