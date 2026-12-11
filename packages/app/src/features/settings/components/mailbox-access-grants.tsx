"use client";

import type { MailboxAccessGrant } from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { settingsSurfaceVariants } from "@quieter/app/features/settings/components/settings-layout";
import { cn } from "@quieter/ui/cn";
import { SearchableSelect } from "@quieter/ui/searchable-select";
import type { SearchableSelectOption } from "@quieter/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";

type AccessMember = {
  user: { email: string; name: string | null };
  userId: string;
};

type AccessDivision = { id: string; name: string };

type MailboxAccessChoice = {
  grant: MailboxAccessGrant;
  option: SearchableSelectOption;
};

const viewAndReply = [
  { label: "Can view", value: "reader" },
  { label: "Can reply", value: "responder" },
] as const;

const accessRoleOptions = {
  division: [...viewAndReply, { label: "Can manage", value: "manager" }],
  everyone: viewAndReply,
  person: [...viewAndReply, { label: "Owner", value: "manager" }],
} as const;

const removeAccessValue = "remove";

export const everyoneAccessTitle = "Everyone on the team";
export const everyoneAccessDescription = "Current and future team members";

export const getMailboxAccessGrantKey = (grant: MailboxAccessGrant) => {
  if (grant.kind === "person") {
    return `person:${grant.userId}`;
  }
  if (grant.kind === "division") {
    return `division:${grant.divisionId}`;
  }
  return grant.kind;
};

export const getMemberDisplayName = (member: AccessMember) => {
  const trimmedName = member.user.name?.trim() ?? "";
  return trimmedName === "" ? member.user.email : trimmedName;
};

export const getRevokedMailboxAccessGrant = (
  grant: MailboxAccessGrant
): MailboxAccessGrant => {
  if (grant.kind === "everyone") {
    return { kind: "everyone", role: null };
  }
  return { ...grant, role: null };
};

export const getMailboxAccessChoices = ({
  divisions,
  grantedKeys,
  members,
  needsOwner = false,
}: {
  divisions: AccessDivision[];
  grantedKeys: ReadonlySet<string>;
  members: AccessMember[];
  needsOwner?: boolean;
}): MailboxAccessChoice[] => {
  const nameCounts = new Map<string, number>();
  for (const member of members) {
    const name = getMemberDisplayName(member).toLocaleLowerCase();
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  const people = members.map<MailboxAccessChoice>((member) => {
    const label = getMemberDisplayName(member);
    return {
      grant: {
        kind: "person",
        role: needsOwner ? "manager" : "reader",
        userId: member.userId,
      },
      option: {
        detail:
          (nameCounts.get(label.toLocaleLowerCase()) ?? 0) > 1 &&
          label !== member.user.email
            ? member.user.email
            : undefined,
        group: "People",
        keywords: [member.user.email],
        label,
        value: `person:${member.userId}`,
      },
    };
  });
  if (needsOwner) {
    return people;
  }
  const choices: MailboxAccessChoice[] = [
    {
      grant: { kind: "everyone", role: "reader" },
      option: {
        group: "Team",
        keywords: ["everyone", "all members"],
        label: everyoneAccessTitle,
        value: "everyone",
      },
    },
    ...divisions.map((division): MailboxAccessChoice => ({
      grant: { divisionId: division.id, kind: "division", role: "reader" },
      option: {
        group: "Divisions",
        label: division.name,
        value: `division:${division.id}`,
      },
    })),
    ...people,
  ];
  return choices.filter((choice) => !grantedKeys.has(choice.option.value));
};

export const MailboxAccessPicker = ({
  choices,
  disabled,
  id,
  isLoading = false,
  needsOwner = false,
  onAdd,
}: {
  choices: MailboxAccessChoice[];
  disabled?: boolean;
  id?: string;
  isLoading?: boolean;
  needsOwner?: boolean;
  onAdd: (grant: MailboxAccessGrant) => void;
}) => {
  const label = needsOwner ? "Choose an owner" : "Add access";
  let emptyMessage =
    choices.length === 0 ? "No one left to add." : "No matches found.";
  if (isLoading) {
    emptyMessage = "Loading access options…";
  }
  return (
    <SearchableSelect
      aria-label={label}
      className="w-full"
      disabled={disabled}
      emptyMessage={emptyMessage}
      id={id}
      matchTriggerWidth
      onValueChange={(value) => {
        const choice = choices.find((item) => item.option.value === value);
        if (choice !== undefined) {
          onAdd(choice.grant);
        }
      }}
      options={isLoading ? [] : choices.map((choice) => choice.option)}
      placeholder={isLoading ? emptyMessage : label}
      searchPlaceholder={
        needsOwner ? "Search people" : "Search people or divisions"
      }
      value={null}
    />
  );
};

export const MailboxAccessRow = ({
  description,
  disabled,
  grant,
  onChange,
  readOnly = false,
  title,
}: {
  description?: string;
  disabled?: boolean;
  grant: MailboxAccessGrant;
  onChange?: (grant: MailboxAccessGrant) => void;
  readOnly?: boolean;
  title: string;
}) => {
  const roleOptions: readonly { label: string; value: string }[] =
    accessRoleOptions[grant.kind];
  const selectedRole: string = grant.role ?? "";
  const currentLabel =
    roleOptions.find((option) => option.value === selectedRole)?.label ?? "";

  return (
    <div
      className={cn(settingsSurfaceVariants({ variant: "insetRow" }), "gap-3")}
    >
      <span
        className="min-w-0 flex-1 truncate text-body-sm text-fg"
        title={description || title}
      >
        {title}
      </span>
      {readOnly ? (
        <span className="shrink-0 text-caption text-muted-fg">
          {currentLabel}
        </span>
      ) : (
        <Select
          items={[
            ...roleOptions,
            { label: "Remove access", value: removeAccessValue },
          ]}
          onValueChange={(value) => {
            if (value === removeAccessValue) {
              onChange?.(getRevokedMailboxAccessGrant(grant));
              return;
            }
            if (grant.kind === "everyone") {
              const role = accessRoleOptions.everyone.find(
                (option) => option.value === value
              )?.value;
              if (role !== undefined) {
                onChange?.({ ...grant, role });
              }
              return;
            }
            const role = accessRoleOptions[grant.kind].find(
              (option) => option.value === value
            )?.value;
            if (role !== undefined) {
              onChange?.({ ...grant, role });
            }
          }}
          value={selectedRole}
        >
          <SelectTrigger
            aria-description={description || undefined}
            aria-label={`${title} access`}
            className="w-auto"
            disabled={disabled}
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {roleOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
            <SelectItem value={removeAccessValue}>Remove access</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );
};
