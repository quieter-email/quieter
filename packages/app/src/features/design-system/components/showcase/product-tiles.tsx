"use client";

import { DragDropVerticalIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { ConversationArt } from "@quieter/app/components/conversation-art";
import { InboxZeroArt } from "@quieter/app/features/message-list/components/inbox-zero-art";
import { MailboxSummary } from "@quieter/app/features/navigation/components/mailbox-summary";
import type { MailboxSummaryItem } from "@quieter/app/features/navigation/components/mailbox-summary";
import { BillingProductCard } from "@quieter/app/features/settings/components/billing-product-card";
import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import {
  moveItem,
  ReorderProvider,
  useReorderRow,
} from "@quieter/app/lib/reorder";
import type { BillingProductId } from "@quieter/billing/plans";
import { Icon } from "@quieter/ui/icon";
import {
  PopupMenuButton,
  PopupMenuGroupLabel,
  PopupMenuSurface,
} from "@quieter/ui/popup-menu";
import { sortableRowClassName } from "@quieter/ui/reorder-motion";
import { SettingsCard, SettingsRowLayout } from "@quieter/ui/settings-layout";
import { Surface } from "@quieter/ui/surface";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { useState } from "react";
import type { ReactNode } from "react";

const EmptyScene = ({
  art,
  description,
  onNext,
  title,
}: {
  art: ReactNode;
  description: string;
  onNext: () => void;
  title: string;
}) => (
  <div className="flex flex-col items-center text-center">
    <button
      aria-label={`Next illustration for ${title}`}
      className="flex h-35 cursor-pointer items-end rounded-section focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      onClick={onNext}
      type="button"
    >
      {art}
    </button>
    <Text weight="medium">{title}</Text>
    <Text className="mt-1" tone="muted">
      {description}
    </Text>
  </div>
);

/** Each mount of the artwork moves on to its next scene. */
export const InboxZeroTile = () => {
  const [turn, setTurn] = useState(0);
  return (
    <EmptyScene
      art={<InboxZeroArt key={turn} />}
      description="Everything is handled."
      onNext={() => {
        setTurn((current) => current + 1);
      }}
      title="Inbox Zero"
    />
  );
};

export const EmptyReaderTile = () => {
  const [scene, setScene] = useState<"last-light" | "updraft">("updraft");
  return (
    <EmptyScene
      art={<ConversationArt key={scene} scene={scene} />}
      description="Choose a conversation to begin."
      onNext={() => {
        setScene(scene === "updraft" ? "last-light" : "updraft");
      }}
      title="No conversation open"
    />
  );
};

const teams: { mailboxes: MailboxSummaryItem[]; name: string }[] = [
  {
    mailboxes: [
      {
        displayName: "Alex Morgan",
        emailAddress: "alex@example.com",
        unread: 4,
      },
      {
        displayName: "Newsletters",
        emailAddress: "reads@example.com",
        unread: 0,
      },
    ],
    name: "Personal",
  },
  {
    mailboxes: [
      {
        displayName: "Hello",
        emailAddress: "hello@studio.example",
        unread: 12,
      },
      {
        displayName: "Print desk",
        emailAddress: "print@studio.example",
        unread: 3,
      },
      {
        displayName: "Bookings",
        emailAddress: "book@studio.example",
        unread: 0,
      },
      {
        displayName: "Invoices",
        emailAddress: "bills@studio.example",
        unread: 1,
      },
    ],
    name: "Studio",
  },
];

const SortableMailbox = ({
  group,
  index,
  isActive,
  mailbox,
  onSelect,
}: {
  group: string;
  index: number;
  isActive: boolean;
  mailbox: MailboxSummaryItem;
  onSelect: () => void;
}) => {
  const { handleRef, ref } = useReorderRow({
    data: { name: mailbox.displayName ?? mailbox.emailAddress },
    group,
    id: mailbox.emailAddress,
    index,
  });
  return (
    <div className={sortableRowClassName} ref={ref}>
      <PopupMenuButton
        aria-current={isActive ? "page" : undefined}
        className="cursor-grab touch-pan-y active:cursor-grabbing"
        onClick={onSelect}
        ref={handleRef}
      >
        {isActive ? (
          <Icon aria-hidden icon={Tick02Icon} />
        ) : (
          <span className="flex opacity-40 transition-opacity group-hover/reorder:opacity-100 motion-reduce:transition-none">
            <Icon aria-hidden icon={DragDropVerticalIcon} tone="muted" />
          </span>
        )}
        <MailboxSummary className="flex-1 text-start" mailbox={mailbox} />
      </PopupMenuButton>
    </div>
  );
};

const MailboxTeam = ({
  active,
  mailboxes: initialMailboxes,
  name,
  onSelect,
}: {
  active: string;
  mailboxes: MailboxSummaryItem[];
  name: string;
  onSelect: (address: string) => void;
}) => {
  const [mailboxes, setMailboxes] = useState(initialMailboxes);
  return (
    <ReorderProvider
      onReorder={({ index, initialIndex }) => {
        setMailboxes(moveItem(mailboxes, initialIndex, index));
      }}
    >
      <PopupMenuGroupLabel>{name}</PopupMenuGroupLabel>
      {mailboxes.map((mailbox, index) => (
        <SortableMailbox
          group={name}
          index={index}
          isActive={mailbox.emailAddress === active}
          key={mailbox.emailAddress}
          mailbox={mailbox}
          onSelect={() => {
            onSelect(mailbox.emailAddress);
          }}
        />
      ))}
    </ReorderProvider>
  );
};

export const MailboxesTile = () => {
  const [active, setActive] = useState("alex@example.com");
  return (
    <PopupMenuSurface className="w-60 max-w-full">
      {teams.map(({ mailboxes, name }) => (
        <MailboxTeam
          active={active}
          key={name}
          mailboxes={mailboxes}
          name={name}
          onSelect={setActive}
        />
      ))}
    </PopupMenuSurface>
  );
};

export const BillingTile = () => {
  const [plan, setPlan] = useState<BillingProductId>("pro");
  const [overage, setOverage] = useState(true);
  return (
    // The full activity list is taller than the tile, so it scrolls inside.
    <div className="flex size-full overflow-y-auto p-3">
      <div className="m-auto flex w-full max-w-xl flex-col gap-2">
        <ManagedUsageSummary
          includedUsageCents={plan === "pro" ? 2000 : 1000}
          usage={{
            billableCostCents: 0,
            breakdown: [
              { costCents: 286, kind: "aiChat" },
              { costCents: 74, kind: "aiMemory" },
              { costCents: 148, kind: "semanticSearch" },
              { costCents: 96, kind: "importance" },
              { costCents: 62, kind: "autoLabel" },
              { costCents: 56, kind: "inboundMail" },
              { costCents: 132, kind: "outboundMail" },
              { costCents: 41, kind: "other" },
            ],
            managedUsageCostCents: 895,
          }}
        />
        <Surface padding="none">
          {(["managed", "pro"] as const).map((productId) => (
            <BillingProductCard
              compact
              currentProduct={plan}
              isAnyCheckoutPending={false}
              isStartingCheckout={false}
              key={productId}
              onCheckout={() => {
                setPlan(productId);
              }}
              productId={productId}
            />
          ))}
        </Surface>
        <SettingsCard>
          <SettingsRowLayout
            action={
              <Switch
                aria-label="Allow overage"
                checked={overage}
                onCheckedChange={setOverage}
              >
                <SwitchThumb />
              </Switch>
            }
            title="Allow overage"
          />
        </SettingsCard>
      </div>
    </div>
  );
};
