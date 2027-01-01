"use client";

import { Search01Icon } from "@hugeicons/core-free-icons";
import { MailSubviewHeader } from "@quieter/app/features/mailbox/components/mail-subview-header";
import { MailboxOrganizer } from "@quieter/app/features/navigation/components/mailbox-organizer";
import { isGmailSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { WorkspaceHeader } from "@quieter/ui/workspace-section";
import { domAnimation, LazyMotion } from "motion/react";
import { useRef, useState } from "react";

import { EditorContainer } from "./automation-editor";
import type { AutomationFilters } from "./automation-group";
import { GmailSenderRules } from "./gmail-sender-rules";
import { MailActionsWorkspace } from "./mail-actions-workspace";

const statuses = [
  { label: "All statuses", value: "all" },
  { label: "Enabled", value: "enabled" },
  { label: "Paused", value: "paused" },
] as const;

export const AutomationsWorkspace = ({
  canManage,
  mailboxId,
  managed,
  onOpenSidebar,
}: {
  canManage: boolean;
  mailboxId: string;
  managed: boolean;
  onOpenSidebar: () => void;
}) => {
  const [filters, setFilters] = useState<AutomationFilters>({
    query: "",
    status: "all",
  });
  const container = useRef<HTMLDivElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const changeFilters = (next: AutomationFilters) => {
    scrollArea.current?.scrollTo({ top: 0 });
    setFilters(next);
  };
  const showSenderRules = !managed && !isGmailSandboxMailboxId(mailboxId);
  const searchLabel =
    managed || showSenderRules
      ? "Search rules and AI actions"
      : "Search AI actions";
  return (
    <EditorContainer value={container}>
      <LazyMotion features={domAnimation}>
        <div className="@container flex min-h-0 w-full flex-1 flex-col">
          <WorkspaceHeader>
            <MailSubviewHeader
              className="flex-wrap"
              onOpenSidebar={onOpenSidebar}
              title="Automations"
            >
              <div className="flex min-w-0 items-center gap-2 @max-2xl:order-last @max-2xl:w-full">
                <div className="min-w-0 flex-1 @2xl:w-72 @2xl:flex-none">
                  <InputGroup chrome="toolbar">
                    <InputAddon
                      aria-hidden
                      className="ml-3 flex shrink-0 items-center"
                    >
                      <Icon icon={Search01Icon} size={14} tone="muted" />
                    </InputAddon>
                    <Input
                      aria-label={searchLabel}
                      chrome="attached"
                      onChange={(event) => {
                        changeFilters({
                          ...filters,
                          query: event.currentTarget.value,
                        });
                      }}
                      placeholder="Search automations"
                      type="search"
                      value={filters.query}
                    />
                  </InputGroup>
                </div>
                <div className="w-32 shrink-0">
                  <Select<AutomationFilters["status"]>
                    items={statuses}
                    value={filters.status}
                    onValueChange={(status) => {
                      changeFilters({ ...filters, status: status ?? "all" });
                    }}
                  >
                    <SelectTrigger
                      aria-label="Filter by status"
                      chrome="toolbar"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectList>
                        {statuses.map(({ label, value }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectList>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </MailSubviewHeader>
          </WorkspaceHeader>
          <div ref={scrollArea} className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-5xl space-y-6 px-4 pt-3 pb-6">
              {managed && (
                <MailboxOrganizer
                  canManage={canManage}
                  filters={filters}
                  mailboxId={mailboxId}
                />
              )}
              {showSenderRules && (
                <GmailSenderRules
                  key={mailboxId}
                  filters={filters}
                  mailboxId={mailboxId}
                />
              )}
              <MailActionsWorkspace filters={filters} mailboxId={mailboxId} />
            </div>
          </div>
        </div>
      </LazyMotion>
      <div ref={container} />
    </EditorContainer>
  );
};
