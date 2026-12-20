"use client";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import {
  filterMcpMailboxes,
  fullFeatureAccess,
  fullMcpAccess,
} from "@quieter/auth/mcp-access";
import type { McpAccess } from "@quieter/auth/mcp-access";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Fieldset } from "@quieter/ui/fieldset";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Separator } from "@quieter/ui/separator";
import { Text } from "@quieter/ui/text";
import { useState, useId } from "react";

type Mailbox = { id: string; name: string | null; email: string };

export const useConnectionPermissions = (
  grant: McpAccess,
  mailboxes: Mailbox[],
  mailOnly: boolean
) => {
  const [access, setAccess] = useState(() => {
    const level = grant.level ?? (mailOnly ? "mail" : "account");
    const accountAccess = grant.permissions.manage ? "manage" : "read";
    const inherited = level === "mail" ? "none" : accountAccess;
    const features: NonNullable<McpAccess["features"]> = grant.features ?? {
      actions: inherited,
      calendar: inherited,
    };
    const mailboxIds = new Set(mailboxes.map(({ id }) => id));
    return {
      features,
      hiddenExcludedMailboxIds:
        grant.mailboxes.kind === "all-except"
          ? grant.mailboxes.ids.filter((id) => !mailboxIds.has(id))
          : [],
      includeFutureMailboxes: grant.mailboxes.kind !== "selected",
      level,
      mailboxIds: filterMcpMailboxes(grant, mailboxes).map(({ id }) => id),
      permissions:
        level === "mail"
          ? { ...grant.permissions, billing: false, manage: false }
          : grant.permissions,
    };
  });
  const initial = filterMcpMailboxes(grant, mailboxes);
  const selectedIds = new Set(access.mailboxIds);
  const unselectedIds = mailboxes
    .filter(({ id }) => !selectedIds.has(id))
    .map(({ id }) => id);
  const excludedIds = [...unselectedIds, ...access.hiddenExcludedMailboxIds];
  const allMailboxesSelected = unselectedIds.length === 0;
  const includesAllMailboxes =
    access.includeFutureMailboxes && excludedIds.length === 0;

  const futureMailboxes = includesAllMailboxes
    ? { kind: "all" as const }
    : { ids: excludedIds, kind: "all-except" as const };
  const value: McpAccess =
    access.level === "full"
      ? { ...fullMcpAccess, features: fullFeatureAccess, level: "full" }
      : {
          features: access.features,
          level: access.level,
          mailboxes: access.includeFutureMailboxes
            ? futureMailboxes
            : { ids: access.mailboxIds, kind: "selected" },
          permissions: access.permissions,
        };
  return {
    fields: {
      access,
      allMailboxesSelected,
      includesAllMailboxes,
      initial,
      mailboxes,
      selectedIds,
      setAccess,
    },
    value,
  };
};
const AccessCheckbox = ({
  checked,
  description,
  disabled,
  indeterminate,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  description?: string | null;
  disabled: boolean;
  indeterminate?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) => {
  const id = useId();
  return (
    <label
      className="flex min-w-0 flex-1 cursor-default items-start gap-3 py-1.5"
      htmlFor={id}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        id={id}
        indeterminate={indeterminate}
        onCheckedChange={onCheckedChange}
      >
        <CheckboxIndicator />
      </Checkbox>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <Text as="span" className="block" size="sm">
          {label}
        </Text>
        {description ? (
          <Text as="span" className="block" size="caption" tone="muted">
            {description}
          </Text>
        ) : null}
      </span>
    </label>
  );
};

export const ConnectionPermissions = ({
  fields,
  isBusy,
}: {
  fields: ReturnType<typeof useConnectionPermissions>["fields"];
  isBusy: boolean;
}) => {
  const {
    access,
    setAccess,
    mailboxes,
    selectedIds,
    allMailboxesSelected,
    includesAllMailboxes,
    initial,
  } = fields;
  const [mailboxSearch, setMailboxSearch] = useState("");
  const [previous, setPrevious] = useState(access);
  const isFullAccess = access.level === "full";
  const mailOnly = access.level === "mail";
  const customLevel = mailOnly ? "mail" : "account";
  const initialIds = new Set(initial.map(({ id }) => id));
  const searchText = mailboxSearch.trim().toLowerCase();
  const listedMailboxes = [
    ...mailboxes.filter(({ id }) => initialIds.has(id)),
    ...mailboxes.filter(({ id }) => !initialIds.has(id)),
  ].filter(({ email: address, name }) =>
    `${address} ${name ?? ""}`.toLowerCase().includes(searchText)
  );
  const setAllMailboxes = (selected: boolean) => {
    setAccess((current) => ({
      ...current,
      level: customLevel,
      mailboxIds: selected ? mailboxes.map(({ id }) => id) : [],
    }));
  };
  const setFeature = (
    feature: keyof typeof access.features,
    checked: boolean
  ) => {
    setAccess((current) => ({
      ...current,
      features: { ...current.features, [feature]: checked ? "manage" : "none" },
      level: customLevel,
    }));
  };
  const setPermission = (
    permission: keyof McpAccess["permissions"],
    allowed: boolean
  ) => {
    setAccess((current) => ({
      ...current,
      level: customLevel,
      permissions: { ...current.permissions, [permission]: allowed },
    }));
  };

  return (
    <Fieldset aria-label="Access">
      <Button
        aria-pressed={isFullAccess}
        disabled={isBusy}
        onClick={() => {
          if (isFullAccess) {
            setAccess(
              previous.level === "full"
                ? { ...access, level: "account" }
                : previous
            );
            return;
          }
          setPrevious(access);
          setAccess({
            features: fullFeatureAccess,
            hiddenExcludedMailboxIds: [],
            includeFutureMailboxes: true,
            level: "full",
            mailboxIds: mailboxes.map(({ id }) => id),
            permissions: fullMcpAccess.permissions,
          });
        }}
        type="button"
        variant="secondary"
      >
        {isFullAccess ? <Icon aria-hidden icon={Tick02Icon} /> : null}
        Full account access
      </Button>
      <Text size="caption" tone="muted">
        All permissions and mailboxes, now and in the future.
      </Text>
      <div>
        {mailboxes.length > 0 ? (
          <Collapsible>
            <div className="flex items-center gap-3">
              <AccessCheckbox
                checked={allMailboxesSelected}
                description="Read and organize mail"
                disabled={isBusy}
                indeterminate={!allMailboxesSelected && selectedIds.size > 0}
                label="All mailboxes"
                onCheckedChange={setAllMailboxes}
              />
              <CollapsibleTrigger
                aria-label={`Choose mailboxes, ${selectedIds.size} of ${mailboxes.length} selected`}
                className="shrink-0"
                variant="text"
              >
                {selectedIds.size} of {mailboxes.length}
              </CollapsibleTrigger>
            </div>
            <CollapsiblePanel keepMounted={false}>
              <div className="grid gap-2 py-2">
                {mailboxes.length > 6 ? (
                  <Input
                    aria-label="Search mailboxes"
                    onChange={(event) => {
                      setMailboxSearch(event.target.value);
                    }}
                    placeholder="Search mailboxes"
                    type="search"
                    value={mailboxSearch}
                  />
                ) : null}
                <div className="-mr-2 max-h-56 scroll-fade-y overflow-y-auto pr-2 pl-7">
                  {listedMailboxes.map((mailbox) => (
                    <AccessCheckbox
                      checked={selectedIds.has(mailbox.id)}
                      description={
                        mailbox.name === mailbox.email ? null : mailbox.name
                      }
                      disabled={isBusy}
                      key={mailbox.id}
                      label={mailbox.email}
                      onCheckedChange={(checked) => {
                        setAccess((current) => ({
                          ...current,
                          level: customLevel,
                          mailboxIds: checked
                            ? [...current.mailboxIds, mailbox.id]
                            : current.mailboxIds.filter(
                                (id) => id !== mailbox.id
                              ),
                        }));
                      }}
                    />
                  ))}
                  {listedMailboxes.length === 0 ? (
                    <Text className="my-1.5" size="sm" tone="muted">
                      No matches
                    </Text>
                  ) : null}
                </div>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        ) : null}
        <AccessCheckbox
          checked={access.includeFutureMailboxes}
          disabled={isBusy}
          label="Future mailboxes"
          onCheckedChange={(includeFutureMailboxes) => {
            setAccess((current) => ({
              ...current,
              includeFutureMailboxes,
              level: customLevel,
            }));
          }}
        />
      </div>
      <Separator />
      <div>
        <AccessCheckbox
          checked={access.permissions.send}
          description={
            !mailOnly && includesAllMailboxes
              ? "Includes transactional mail"
              : null
          }
          disabled={isBusy}
          label="Send mail"
          onCheckedChange={(checked) => {
            setPermission("send", checked);
          }}
        />
        <AccessCheckbox
          checked={access.permissions.delete}
          description="Trash, spam, and permanent deletion"
          disabled={isBusy}
          label="Delete mail"
          onCheckedChange={(checked) => {
            setPermission("delete", checked);
          }}
        />
        <AccessCheckbox
          checked={access.features.calendar === "manage"}
          indeterminate={access.features.calendar === "read"}
          description={
            access.features.calendar === "read"
              ? "Read only"
              : "View, create, edit, and delete events"
          }
          disabled={isBusy}
          label="Calendar"
          onCheckedChange={(checked) => {
            setFeature("calendar", checked);
          }}
        />
        <AccessCheckbox
          checked={access.features.actions === "manage"}
          indeterminate={access.features.actions === "read"}
          description={
            access.features.actions === "read"
              ? "Read only"
              : "Automatic forwarding requires Send and Delete. Actions keep running after you disconnect."
          }
          disabled={isBusy}
          label="Actions"
          onCheckedChange={(checked) => {
            setFeature("actions", checked);
          }}
        />
      </div>
      <Separator />
      <div>
        <AccessCheckbox
          checked={!mailOnly}
          description="Profile, chats, reminders, and teams"
          label="Read account data"
          disabled={isBusy}
          onCheckedChange={(checked) => {
            setAccess((current) => ({
              ...current,
              level: checked ? "account" : "mail",
              permissions: {
                ...current.permissions,
                billing: false,
                manage: false,
              },
            }));
          }}
        />
        <AccessCheckbox
          checked={access.permissions.manage}
          description="Settings, connected apps, and team access"
          label="Manage account"
          disabled={isBusy || mailOnly}
          onCheckedChange={(checked) => {
            setPermission("manage", checked);
          }}
        />
        <AccessCheckbox
          checked={access.permissions.billing}
          label="Billing details"
          disabled={isBusy || mailOnly}
          onCheckedChange={(checked) => {
            setPermission("billing", checked);
          }}
        />
      </div>
    </Fieldset>
  );
};
