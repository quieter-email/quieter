"use client";

import { LayoutRightIcon } from "@hugeicons/core-free-icons";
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
import { useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

export const WorkspaceDockShowcase = () => {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-3">
      <Button
        onClick={() => {
          setOpen((current) => !current);
        }}
        variant="secondary"
      >
        {open ? "Close side panel" : "Open side panel"}
      </Button>
      <div className="flex h-64 overflow-hidden rounded-panel bg-canvas">
        <WorkspaceDock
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
                      Side panel
                    </Text>
                    <IconButtonTooltip label="Close panel">
                      <Button
                        aria-label="Close panel"
                        chrome="toolbar"
                        className="-me-1.75"
                        onClick={() => {
                          setOpen(false);
                        }}
                        size="icon-sm"
                        variant="ghost"
                      >
                        <Icon aria-hidden icon={LayoutRightIcon} />
                      </Button>
                    </IconButtonTooltip>
                  </div>
                </WorkspaceHeader>
                <Text className="mx-4 my-2" size="sm" tone="muted">
                  The panel slides in at its full width.
                </Text>
              </WorkspaceSection>
            </div>
          }
        >
          <WorkspaceSection>
            <WorkspaceHeader>
              <div className="flex items-center gap-2">
                <Input
                  aria-label="Workspace search"
                  className="min-w-0 flex-1"
                  placeholder="Search"
                />
                <WorkspaceHeaderActionSlot
                  className="data-[visible=false]:-ms-2"
                  size="icon-sm"
                  visible={!open}
                >
                  <IconButtonTooltip label="Open side panel">
                    <Button
                      aria-label="Open side panel"
                      chrome="toolbar"
                      focusRing="inset"
                      onClick={() => {
                        setOpen(true);
                      }}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Icon aria-hidden icon={LayoutRightIcon} />
                    </Button>
                  </IconButtonTooltip>
                </WorkspaceHeaderActionSlot>
              </div>
            </WorkspaceHeader>
            <div className="space-y-3 p-4">
              <Text weight="medium">Workspace</Text>
              <Text size="sm" tone="muted">
                Text and controls keep their size as the workspace adjusts.
              </Text>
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
        <SettingsPageHeader title="Preferences">
          Choose how your inbox works for you.
        </SettingsPageHeader>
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
            <SettingsNavigationRow
              variant="choice"
              icon={<Icon icon={LayoutRightIcon} />}
              description="Choose who can read and send email."
              onClick={() => {
                setDialogOpen(true);
              }}
              title="Set up a shared inbox"
            />
          </SettingsCard>
          <SettingsCard>
            <SettingsRowLayout
              variant="step"
              muted
              title="Invite teammates"
              icon={<Icon icon={LayoutRightIcon} />}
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

export const EmptyStateShowcase = () => (
  <div className="flex min-h-64 rounded-md border border-border">
    <EmptyMessageState action={<Button>Start a new message</Button>} />
  </div>
);
