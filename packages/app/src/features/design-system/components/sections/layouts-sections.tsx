"use client";

import {
  File01Icon,
  LayoutRightIcon,
  Mail01Icon,
  UserAdd01Icon,
} from "@hugeicons/core-free-icons";
import { EmptyMessageState } from "@quieter/app/components/empty-message-state";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@quieter/ui/dialog";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import {
  MailListRowDetails,
  mailListRowFrameVariants,
  mailListRowParts,
} from "@quieter/ui/mail-list-row";
import { Pill } from "@quieter/ui/pill";
import {
  SettingsCard,
  SettingsFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRowLayout,
  SettingsSectionLayout,
} from "@quieter/ui/settings-layout";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { WorkspaceDock } from "@quieter/ui/workspace-dock";
import {
  workspaceGutterClassName,
  WorkspaceHeader,
  WorkspaceHeaderActionSlot,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

const dockConversations = [
  {
    email: "nora@example.test",
    files: ["Project timeline.pdf", "Review notes.docx"],
    id: "review",
    nextStep: "Send Nora your notes before Thursday.",
    sender: "Nora Patel",
    subject: "Files for Thursday's review",
    timestamp: "10:42",
  },
  {
    email: "samir@example.test",
    files: ["Lease draft.pdf"],
    id: "lease",
    nextStep: "Confirm the move-in date with Samir.",
    sender: "Samir Haddad",
    subject: "Updated lease for the studio",
    timestamp: "09:15",
  },
  {
    email: "elena@example.test",
    files: ["Train tickets.pdf", "Hotel booking.pdf"],
    id: "travel",
    nextStep: "Add the 08:12 departure to your calendar.",
    sender: "Elena Rossi",
    subject: "Your Berlin itinerary",
    timestamp: "Yesterday",
  },
] as const;

export const WorkspaceDockShowcase = () => {
  const [open, setOpen] = useState(false);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 80rem)");
    const update = () => {
      setNarrow(!desktop.matches);
    };
    update();
    desktop.addEventListener("change", update);
    return () => {
      desktop.removeEventListener("change", update);
    };
  }, []);
  const [query, setQuery] = useState("");
  const matches = dockConversations.filter(({ sender, subject, email }) =>
    `${sender} ${subject} ${email}`
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  );
  const [selectedId, setSelectedId] = useState<string>(dockConversations[0].id);
  const selected =
    dockConversations.find((conversation) => conversation.id === selectedId) ??
    dockConversations[0];

  return (
    <div className="space-y-3">
      <Button
        onClick={() => {
          setOpen((current) => !current);
        }}
        variant="secondary"
      >
        {open ? "Hide details" : "Show details"}
      </Button>
      <div className="flex h-80 overflow-hidden rounded-panel bg-canvas">
        <WorkspaceDock
          contentInert={narrow}
          open={open}
          sidebar={
            <div
              className={cn(
                workspaceGutterClassName,
                "h-full p-(--workspace-gutter) xl:pl-0"
              )}
            >
              <WorkspaceSection className="h-full" layout="surface">
                <WorkspaceHeader>
                  <div className="flex items-center justify-between gap-2">
                    <Text size="sm" weight="medium">
                      Conversation details
                    </Text>
                    <IconButtonTooltip label="Hide details">
                      <Button
                        aria-label="Hide details"
                        chrome="toolbar"
                        className="-me-2"
                        onClick={() => {
                          setOpen(false);
                        }}
                        size="icon"
                        variant="ghost"
                      >
                        <Icon aria-hidden icon={LayoutRightIcon} />
                      </Button>
                    </IconButtonTooltip>
                  </div>
                </WorkspaceHeader>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
                  <div>
                    <Text size="sm" weight="medium">
                      {selected.sender}
                    </Text>
                    <Text size="sm" tone="muted">
                      {selected.email}
                    </Text>
                  </div>
                  <div className="space-y-1">
                    <Text size="caption" tone="muted">
                      Next step
                    </Text>
                    <Text size="sm">{selected.nextStep}</Text>
                  </div>
                  <div className="space-y-1">
                    <Text size="caption" tone="muted">
                      Files
                    </Text>
                    <ul className="space-y-1">
                      {selected.files.map((file) => (
                        <li
                          className="flex min-w-0 items-center gap-2 text-body-sm"
                          key={file}
                        >
                          <span className="shrink-0 text-muted-fg">
                            <Icon aria-hidden icon={File01Icon} size={14} />
                          </span>
                          <span className="truncate">{file}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </WorkspaceSection>
            </div>
          }
        >
          <WorkspaceSection>
            <WorkspaceHeader>
              <div className="flex items-center gap-2">
                <InputGroup chrome="toolbar" className="flex-1">
                  <Input
                    aria-label="Search mail"
                    chrome="attached"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                    }}
                    placeholder="Search mail"
                  />
                </InputGroup>
                <WorkspaceHeaderActionSlot
                  className="data-[visible=false]:-ms-2"
                  visible={!open}
                >
                  <IconButtonTooltip label="Show details">
                    <Button
                      aria-label="Show details"
                      chrome="toolbar"
                      focusRing="inset"
                      onClick={() => {
                        setOpen(true);
                      }}
                      size="icon"
                      variant="ghost"
                    >
                      <Icon aria-hidden icon={LayoutRightIcon} />
                    </Button>
                  </IconButtonTooltip>
                </WorkspaceHeaderActionSlot>
              </div>
            </WorkspaceHeader>
            <div className="@container min-h-0 flex-1 space-y-px overflow-y-auto pb-2">
              {matches.length === 0 && (
                <div className="p-4">
                  <Text size="sm" tone="muted">
                    No matching mail
                  </Text>
                </div>
              )}
              {matches.map((conversation) => (
                <div
                  className={mailListRowFrameVariants({ layout: "stacked" })}
                  key={conversation.id}
                >
                  {conversation.id === selected.id ? (
                    <div aria-hidden className={mailListRowParts.listOverlay} />
                  ) : null}
                  <button
                    aria-label={`Show details for ${conversation.subject}`}
                    aria-pressed={conversation.id === selected.id}
                    className={mailListRowParts.listTrigger}
                    onClick={() => {
                      setSelectedId(conversation.id);
                      setOpen(true);
                    }}
                    type="button"
                  />
                  <div className="flex min-w-0 flex-1 ps-2">
                    <MailListRowDetails
                      layout="stacked"
                      sender={conversation.sender}
                      senderEmail={conversation.email}
                      subject={conversation.subject}
                      timestamp={conversation.timestamp}
                    />
                  </div>
                </div>
              ))}
            </div>
          </WorkspaceSection>
        </WorkspaceDock>
      </div>
    </div>
  );
};

export const SettingsLayoutsShowcase = () => {
  const [previews, setPreviews] = useState(true);
  const [updates, setUpdates] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <>
      <div className="space-y-6 pb-3">
        <SettingsPageHeader title="Preferences" />
        <SettingsSectionLayout title="Reading">
          <SettingsCard>
            <SettingsFieldRow
              action={
                <Switch
                  aria-label="Show message previews"
                  checked={previews}
                  onCheckedChange={setPreviews}
                >
                  <SwitchThumb />
                </Switch>
              }
              label="Message previews"
              value="Show a short preview beside each subject."
            />
            <SettingsNavigationRow
              badge={<Pill tone="cyan">Catch-all</Pill>}
              description="Choose who can use this mailbox."
              onClick={() => {
                setDialogOpen(true);
              }}
              title="Mailbox access"
            />
          </SettingsCard>
        </SettingsSectionLayout>
        <SettingsSectionLayout title="Getting started">
          <SettingsCard>
            <SettingsRowLayout
              variant="step"
              icon={<Icon icon={Mail01Icon} />}
              title="Set up a shared inbox"
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setDialogOpen(true);
                  }}
                >
                  Set up
                </Button>
              }
            >
              Choose who can read and send email.
            </SettingsRowLayout>
            <SettingsRowLayout
              variant="step"
              muted
              title="Invite teammates"
              icon={<Icon icon={UserAdd01Icon} />}
            >
              Create the inbox before inviting people.
            </SettingsRowLayout>
          </SettingsCard>
        </SettingsSectionLayout>
        <SettingsSectionLayout
          title="Notifications"
          action={
            <Button
              size="text"
              variant="ghost"
              disabled={!updates}
              onClick={() => {
                setUpdates(false);
              }}
            >
              Reset
            </Button>
          }
        >
          <SettingsCard>
            <SettingsInsetRows density="compact">
              <SettingsInsetRow>
                <Text className="flex-1">Product updates</Text>
                <Switch
                  aria-label="Product updates"
                  checked={updates}
                  onCheckedChange={setUpdates}
                  size="sm"
                >
                  <SwitchThumb />
                </Switch>
              </SettingsInsetRow>
            </SettingsInsetRows>
          </SettingsCard>
        </SettingsSectionLayout>
      </div>
      <Dialog onOpenChange={setDialogOpen} open={dialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mailbox access</DialogTitle>
            <DialogDescription>
              Everyone on the team can read and send from this mailbox.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCloseButton variant="default">Done</DialogCloseButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ShowcaseRow label="Setup choices">
        <div className="grid w-full gap-3 @md:grid-cols-2">
          <Button variant="card">
            <span className="text-body font-medium">Connect a mailbox</span>
            <span className="text-body-sm text-muted-fg">
              Use an existing email account.
            </span>
          </Button>
          <Button variant="card">
            <span className="text-body font-medium">Use your domain</span>
            <span className="text-body-sm text-muted-fg">
              Create a managed mailbox.
            </span>
          </Button>
        </div>
      </ShowcaseRow>
    </>
  );
};

export const MobileHeaderShowcase = () => (
  <>
    <ShowcaseRow label="With menu">
      <div className="w-full max-w-sm overflow-hidden rounded-md border border-border">
        <MobileHeader
          className="lg:flex"
          leading="sidebar"
          onLeadingClick={() => {
            // Sample only. The product opens the sidebar.
          }}
          title="Inbox"
        />
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="With back button">
      <div className="w-full max-w-sm overflow-hidden rounded-md border border-border">
        <MobileHeader
          className="lg:flex"
          leading="back"
          onLeadingClick={() => {
            // Sample only. The product returns to the list.
          }}
          title="Design review"
        />
      </div>
    </ShowcaseRow>
  </>
);

export const EmptyStateShowcase = () => {
  const frame = useRef<HTMLDivElement>(null);
  const visible = useInView(frame, { amount: 0.4 });
  const [replay, setReplay] = useState(0);
  return (
    <div
      className="flex min-h-64 rounded-panel border border-border"
      ref={frame}
    >
      <EmptyMessageState
        action={
          <Button
            onClick={() => {
              setReplay((current) => current + 1);
            }}
          >
            Replay
          </Button>
        }
        animationKey={`${visible}-${replay}`}
      />
    </div>
  );
};
