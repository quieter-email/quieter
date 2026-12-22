"use client";

import { Tick02Icon } from "@hugeicons/core-free-icons";
import { ConversationArt } from "@quieter/app/components/conversation-art";
import { InboxZeroArt } from "@quieter/app/features/message-list/components/inbox-zero-art";
import { MailboxSummary } from "@quieter/app/features/navigation/components/mailbox-summary";
import type { MailboxSummaryItem } from "@quieter/app/features/navigation/components/mailbox-summary";
import {
  SwitcherMailboxRow,
  SwitcherTeamLabel,
  SwitcherTeamSection,
} from "@quieter/app/features/navigation/components/mailbox-switcher-sortable";
import type { SwitcherDragData } from "@quieter/app/features/navigation/components/mailbox-switcher-sortable";
import { BillingProductCard } from "@quieter/app/features/settings/components/billing-product-card";
import { ManagedUsageSummary } from "@quieter/app/features/settings/components/organization-settings/organization-mail-usage-settings";
import { moveItem, ReorderProvider } from "@quieter/app/lib/reorder";
import type { BillingProductId } from "@quieter/billing/plans";
import { Icon } from "@quieter/ui/icon";
import { PopupMenuButton, PopupMenuSurface } from "@quieter/ui/popup-menu";
import { ReorderHandle } from "@quieter/ui/reorder-handle";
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

const initialTeams: { mailboxes: MailboxSummaryItem[]; name: string }[] = [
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

export const MailboxesTile = () => {
  const [active, setActive] = useState("alex@example.com");
  const [teams, setTeams] = useState(initialTeams);
  const [collapsedTeams, setCollapsedTeams] = useState<string[]>([]);
  const [sortingTeams, setSortingTeams] = useState(false);
  return (
    // The list keeps its place while teams collapse under it.
    <div className="flex h-86 w-64 max-w-full items-start">
      <PopupMenuSurface className="w-full">
        <ReorderProvider<SwitcherDragData>
          onDragEnd={() => {
            setSortingTeams(false);
          }}
          onDragStart={(event) => {
            setSortingTeams(event.operation.source?.type === "teams");
          }}
          onReorder={({ data, index, initialIndex }) => {
            setTeams(
              data.mailboxId === undefined
                ? moveItem(teams, initialIndex, index)
                : teams.map((team) =>
                    team.name === data.groupId
                      ? {
                          ...team,
                          mailboxes: moveItem(
                            team.mailboxes,
                            initialIndex,
                            index
                          ),
                        }
                      : team
                  )
            );
          }}
        >
          <div
            className="relative flex flex-col gap-2.5"
            data-mailbox-switcher-list
          >
            {teams.map(({ mailboxes, name }, teamIndex) => {
              const collapsed = collapsedTeams.includes(name);
              const closed = collapsed || sortingTeams;
              return (
                <SwitcherTeamSection
                  collapsed={collapsed}
                  disabled={false}
                  groupId={name}
                  renderHeader={(handleRef) => (
                    <>
                      <PopupMenuButton
                        aria-expanded={!closed}
                        className="min-w-0 flex-1"
                        onClick={() => {
                          setCollapsedTeams(
                            collapsed
                              ? collapsedTeams.filter((team) => team !== name)
                              : [...collapsedTeams, name]
                          );
                        }}
                      >
                        <SwitcherTeamLabel
                          closed={closed}
                          name={name}
                          unread={
                            collapsed &&
                            !sortingTeams &&
                            mailboxes.some(({ unread }) => unread > 0)
                          }
                        />
                      </PopupMenuButton>
                      <ReorderHandle
                        label={`Reorder ${name}`}
                        ref={handleRef}
                      />
                    </>
                  )}
                  index={teamIndex}
                  key={name}
                  name={name}
                  sortingTeams={sortingTeams}
                >
                  {mailboxes.map((mailbox, index) => {
                    const label = mailbox.displayName ?? mailbox.emailAddress;
                    const isActive = mailbox.emailAddress === active;
                    return (
                      <SwitcherMailboxRow
                        disabled={closed}
                        groupId={name}
                        index={index}
                        key={mailbox.emailAddress}
                        mailboxId={mailbox.emailAddress}
                        name={label}
                      >
                        {(handleRef) => (
                          <div className="flex items-center gap-1">
                            <PopupMenuButton
                              aria-current={isActive ? "page" : undefined}
                              className="min-w-0 flex-1"
                              onClick={() => {
                                setActive(mailbox.emailAddress);
                              }}
                            >
                              <span
                                aria-hidden
                                className="flex size-4 shrink-0 items-center"
                              >
                                {isActive && (
                                  <Icon icon={Tick02Icon} size={14} />
                                )}
                              </span>
                              <MailboxSummary
                                className="flex-1 text-start"
                                mailbox={mailbox}
                              />
                            </PopupMenuButton>
                            <ReorderHandle
                              label={`Reorder ${label}`}
                              ref={handleRef}
                            />
                          </div>
                        )}
                      </SwitcherMailboxRow>
                    );
                  })}
                </SwitcherTeamSection>
              );
            })}
          </div>
        </ReorderProvider>
      </PopupMenuSurface>
    </div>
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
