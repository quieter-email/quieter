import type { AutomationFilters } from "@quieter/app/features/mail-actions/components/automation-group";
import type { RouterOutputs } from "@quieter/orpc";

export type MailboxOrganizerProps = {
  canManage: boolean;
  filters: AutomationFilters;
  mailboxId: string;
};

export type ManagedRule = RouterOutputs["mail"]["listManagedRules"][number];

export type ManagedRuleBackfills =
  RouterOutputs["mail"]["listManagedRuleBackfills"];

export type ManagedRulePreview = RouterOutputs["mail"]["previewManagedRule"];

export type PendingRowAction = "delete" | "update";
