"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowLeft01Icon,
  Cancel01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { SidebarFooterLinks } from "@quieter/app/features/navigation/components/sidebar-footer-links";
import {
  SidebarMode,
  SidebarNavItem,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import type { CalendarAccount, CalendarSummary } from "@quieter/calendar";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Calendar } from "@quieter/ui/calendar";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { ColorPicker } from "@quieter/ui/color-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Pill } from "@quieter/ui/pill";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { Skeleton } from "@quieter/ui/skeleton";
import {
  WorkspaceSidebar,
  WorkspaceSidebarButton,
} from "@quieter/ui/workspace-sidebar";
import { Link, useLocation } from "@tanstack/react-router";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { getCalendarRefKey } from "../domain/calendar-event-form";

export type CalendarConnectionTarget =
  | {
      kind: "add";
      provider: "google_calendar" | "microsoft_calendar";
      source: "sidebar" | "empty";
    }
  | { kind: "account"; accountId: string };

const accountConnectionActions = {
  "needs-mailbox": {
    description: "Connect this Gmail mailbox to use its calendars.",
    label: "Connect Gmail",
  },
  "needs-permission": {
    description: "Allow calendar access for this mailbox.",
    label: "Enable calendar",
  },
  "needs-reconnect": {
    description: "Reconnect this mailbox to refresh its calendars.",
    label: "Reconnect",
  },
} satisfies Record<
  Exclude<CalendarAccount["status"], "connected">,
  { description: string; label: string }
>;

type CalendarSidebarProps = {
  accounts: CalendarAccount[];
  calendars: CalendarSummary[];
  canCreate: boolean;
  canConnectMicrosoft: boolean;
  collapsed: boolean;
  date: string;
  hiddenCalendarKeys: string[];
  highlightedDates?: { end: string; start: string };
  isCalendarListPending: boolean;
  isConfigured: boolean;
  isMobileOpen: boolean;
  onConnect: (target: CalendarConnectionTarget) => void;
  onCreate: () => void;
  onDateChange: (date: string) => void;
  onMobileOpenChange: (open: boolean) => void;
  onToggleCalendar: (calendar: CalendarSummary) => void;
  onUpdateCalendarColor: (
    calendar: CalendarSummary,
    color: string
  ) => Promise<boolean>;
  pendingCalendarColorKey: string | null;
  pendingConnection: CalendarConnectionTarget | null;
  preview: boolean;
};

const CalendarColorControl = ({
  calendar,
  canUpdate,
  children,
  disabled,
  onUpdateCalendarColor,
  pending,
  presets,
}: Pick<CalendarSidebarProps, "onUpdateCalendarColor"> & {
  calendar: CalendarSummary;
  canUpdate: boolean;
  children: ReactNode;
  disabled: boolean;
  pending: boolean;
  presets: NonNullable<ComponentProps<typeof ColorPicker>["presets"]>;
}) => {
  const [draftColor, setDraftColor] = useState<string>();
  const color = calendar.color?.toLowerCase() ?? "var(--q-blue)";
  const isChanged = draftColor !== undefined && draftColor !== color;
  const applyColor = async (nextColor: string) => {
    if (await onUpdateCalendarColor(calendar, nextColor)) {
      setDraftColor(undefined);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex min-w-0 items-center gap-2.5 py-1">
        {children}
        {canUpdate ? (
          <ColorPicker
            disabled={disabled}
            label={`Change ${calendar.name} color`}
            onValueChange={setDraftColor}
            presets={presets}
            trigger="swatch"
            value={draftColor ?? color}
          />
        ) : null}
      </div>
      {isChanged ? (
        <ActionFooter>
          <Button
            aria-label={`Cancel ${calendar.name} color change`}
            disabled={disabled}
            onClick={() => {
              setDraftColor(undefined);
            }}
            size="sm"
            variant="secondary"
          >
            Cancel
          </Button>
          <Button
            aria-label={`Apply ${calendar.name} color`}
            disabled={disabled}
            onClick={() => {
              void applyColor(draftColor);
            }}
            pending={pending}
            size="sm"
          >
            Apply
          </Button>
        </ActionFooter>
      ) : null}
    </div>
  );
};

const CalendarMailboxSettingsItem = ({
  account,
  close,
}: {
  account: CalendarAccount;
  close?: () => void;
}) => {
  const returnTo = useLocation({ select: (location) => location.href });
  return (
    <DropdownMenuItem
      render={
        <Link
          onClick={close}
          search={{
            from: returnTo,
            mailboxId:
              account.provider === "microsoft_calendar"
                ? undefined
                : (account.mailboxId ?? ""),
            tab:
              account.provider === "microsoft_calendar"
                ? "connectors"
                : "mailboxes",
          }}
          to="/settings"
        />
      }
    >
      {account.provider === "microsoft_calendar"
        ? "Manage connection"
        : "Manage mailbox"}
    </DropdownMenuItem>
  );
};

const CalendarSidebarContent = ({
  accounts,
  calendars,
  canConnectMicrosoft,
  canCreate,
  close,
  date,
  hiddenCalendarKeys,
  highlightedDates,
  isCalendarListPending,
  isConfigured,
  onConnect,
  onCreate,
  onDateChange,
  onToggleCalendar,
  onUpdateCalendarColor,
  pendingCalendarColorKey,
  pendingConnection,
  preview,
}: Omit<
  CalendarSidebarProps,
  "collapsed" | "isMobileOpen" | "onMobileOpenChange"
> & {
  close?: () => void;
}) => {
  const selectedDate = new Date(`${date}T12:00:00`);
  const calendarColorNames = new Map<string, string>();
  for (const calendar of calendars) {
    if (calendar.color) {
      const color = calendar.color.toLowerCase();
      if (!calendarColorNames.has(color)) {
        calendarColorNames.set(color, calendar.name);
      }
    }
  }
  const mode = close ? "standard" : "expanded";
  const colorPresets = [...calendarColorNames].map(([color, name]) => ({
    color,
    label: `Use ${name} color`,
    value: color,
  }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 px-4 py-6 lg:px-3.5 lg:pt-7 lg:pb-4">
      <div className="-my-px flex items-center justify-between px-1 lg:px-0">
        <SidebarNavItem
          entry={{ icon: ArrowLeft01Icon, label: "Back to mail" }}
          nativeButton={false}
          onClick={close}
          render={
            <Link
              from="/"
              resetScroll={false}
              search={(previous) => ({ ...previous, workspace: undefined })}
              to="."
            />
          }
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders a native anchor through its render slot.
          role="link"
        >
          Back to mail
        </SidebarNavItem>
        {close ? (
          <IconButtonTooltip label="Close calendar sidebar">
            <Button
              aria-label="Close calendar sidebar"
              onClick={close}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Cancel01Icon} />
            </Button>
          </IconButtonTooltip>
        ) : null}
      </div>
      <div className="px-1 lg:px-0">
        <WorkspaceSidebarButton
          mode={mode}
          treatment="primary"
          disabled={!canCreate}
          onClick={() => {
            onCreate();
            close?.();
          }}
        >
          <Icon aria-hidden icon={Add01Icon} />
          New event
        </WorkspaceSidebarButton>
      </div>
      <div className="-mx-2 min-h-0 flex-1 space-y-6 overflow-y-auto">
        <Calendar
          className="mx-auto"
          density={close ? "default" : "compact"}
          formatters={{
            formatWeekdayName: (weekday) =>
              weekday
                .toLocaleDateString(undefined, { weekday: "short" })
                .slice(0, 2),
          }}
          highlightedRange={
            highlightedDates
              ? {
                  from: new Date(`${highlightedDates.start}T12:00:00`),
                  to: new Date(`${highlightedDates.end}T12:00:00`),
                }
              : undefined
          }
          mode="single"
          month={selectedDate}
          navPlacement="end"
          onMonthChange={(month) => {
            onDateChange(
              `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}-01`
            );
          }}
          onSelect={(value) => {
            if (value) {
              onDateChange(
                `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
              );
              close?.();
            }
          }}
          selected={selectedDate}
        />
        <div className="space-y-2 px-3 lg:px-2">
          <Popover>
            <SidebarNavItem render={<PopoverTrigger />}>
              Calendars
              <span className="flex h-lh min-w-0 flex-1 items-center justify-end text-micro text-muted-fg tabular-nums">
                {isCalendarListPending ? (
                  <>
                    <Skeleton className="h-2.5 w-12" />
                    <span className="sr-only">Loading calendars</span>
                  </>
                ) : (
                  `${
                    calendars.filter(
                      (calendar) =>
                        !hiddenCalendarKeys.includes(
                          getCalendarRefKey(calendar)
                        )
                    ).length
                  } shown`
                )}
              </span>
              <Icon aria-hidden icon={ArrowDown01Icon} />
            </SidebarNavItem>
            <PopoverContent align="start" size="sm">
              <PopoverTitle>Calendars</PopoverTitle>
              <div className="mt-3 max-h-96 space-y-4 overflow-y-auto">
                {accounts.map((account) => (
                  <section className="space-y-2" key={account.id}>
                    <div className="flex min-w-0 items-center gap-1">
                      <h2
                        className="min-w-0 flex-1 truncate text-caption font-medium text-muted-fg"
                        title={account.email ?? account.name}
                      >
                        {account.email ?? account.name}
                      </h2>
                      {preview ? null : (
                        <DropdownMenu>
                          <IconButtonTooltip label={`Manage ${account.name}`}>
                            <DropdownMenuTrigger
                              aria-label={`Manage ${account.name}`}
                              render={<Button size="icon-sm" variant="ghost" />}
                            >
                              <Icon aria-hidden icon={MoreHorizontalIcon} />
                            </DropdownMenuTrigger>
                          </IconButtonTooltip>
                          <DropdownMenuContent align="start" size="compact">
                            <DropdownMenuItem
                              disabled={pendingConnection !== null}
                              onSelect={() => {
                                onConnect({
                                  accountId: account.id,
                                  kind: "account",
                                });
                              }}
                            >
                              Reconnect account
                            </DropdownMenuItem>
                            <CalendarMailboxSettingsItem
                              account={account}
                              close={close}
                            />
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    {account.status === "connected" ? null : (
                      <div>
                        <Button
                          disabled={
                            !(account.provider === "microsoft_calendar"
                              ? canConnectMicrosoft
                              : isConfigured) || pendingConnection !== null
                          }
                          onClick={() => {
                            onConnect({
                              accountId: account.id,
                              kind: "account",
                            });
                          }}
                          pending={
                            pendingConnection?.kind === "account" &&
                            pendingConnection.accountId === account.id
                          }
                          size="sm"
                          title={
                            account.provider === "microsoft_calendar"
                              ? "Reconnect this Outlook account to refresh its calendars."
                              : accountConnectionActions[account.status]
                                  .description
                          }
                          variant="secondary"
                        >
                          {account.provider === "microsoft_calendar"
                            ? "Reconnect"
                            : accountConnectionActions[account.status].label}
                        </Button>
                      </div>
                    )}
                    {calendars
                      .filter(
                        (calendar) => calendar.connectionId === account.id
                      )
                      .map((calendar) => (
                        <CalendarColorControl
                          calendar={calendar}
                          canUpdate={account.provider !== "microsoft_calendar"}
                          disabled={
                            account.status !== "connected" ||
                            pendingCalendarColorKey !== null
                          }
                          key={getCalendarRefKey(calendar)}
                          onUpdateCalendarColor={onUpdateCalendarColor}
                          pending={
                            pendingCalendarColorKey ===
                            getCalendarRefKey(calendar)
                          }
                          presets={colorPresets}
                        >
                          <label className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-body-sm">
                            <Checkbox
                              aria-label={`Show ${calendar.name}`}
                              checked={
                                !hiddenCalendarKeys.includes(
                                  getCalendarRefKey(calendar)
                                )
                              }
                              onCheckedChange={() => {
                                onToggleCalendar(calendar);
                              }}
                            >
                              <CheckboxIndicator />
                            </Checkbox>
                            <span
                              className="min-w-0 flex-1 truncate"
                              title={calendar.name}
                            >
                              {calendar.name}
                            </span>
                            {calendar.access === "read" ||
                            calendar.access === "busy" ? (
                              <Pill size="xs" tone="neutral">
                                Read only
                              </Pill>
                            ) : null}
                          </label>
                        </CalendarColorControl>
                      ))}
                  </section>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          {preview ? null : (
            <DropdownMenu>
              <SidebarNavItem
                entry={{ icon: Add01Icon, label: "Add account" }}
                disabled={pendingConnection !== null}
                pending={
                  pendingConnection?.kind === "add" &&
                  pendingConnection.source === "sidebar"
                }
                render={<DropdownMenuTrigger />}
              >
                Add account
              </SidebarNavItem>
              <DropdownMenuContent align="start" size="compact">
                <DropdownMenuItem
                  disabled={!isConfigured || pendingConnection !== null}
                  onSelect={() => {
                    onConnect({
                      kind: "add",
                      provider: "google_calendar",
                      source: "sidebar",
                    });
                  }}
                >
                  Gmail mailbox
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canConnectMicrosoft || pendingConnection !== null}
                  onSelect={() => {
                    onConnect({
                      kind: "add",
                      provider: "microsoft_calendar",
                      source: "sidebar",
                    });
                  }}
                >
                  Outlook Calendar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      <div className="p-1 lg:p-0">
        <SidebarFooterLinks onRequestClose={close} />
      </div>
    </div>
  );
};

export const CalendarSidebar = ({
  collapsed,
  isMobileOpen,
  onMobileOpenChange,
  ...props
}: CalendarSidebarProps) => (
  <WorkspaceSidebar
    collapsed={collapsed}
    isMobileOpen={isMobileOpen}
    label="Calendar sidebar"
    onMobileOpenChange={onMobileOpenChange}
  >
    {(close) => (
      <SidebarMode value={close ? "standard" : "expanded"}>
        <div className="@container flex min-h-0 flex-1 flex-col">
          <CalendarSidebarContent {...props} close={close} />
        </div>
      </SidebarMode>
    )}
  </WorkspaceSidebar>
);
