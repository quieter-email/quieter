"use client";

import { Add01Icon, Mail01Icon } from "@hugeicons/core-free-icons";
import { Button } from "@quieter/ui/button";
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@quieter/ui/dialog";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { useState } from "react";

import { useGmailSenderRules } from "../domain/gmail-sender-rules";
import { ActionNotice } from "./action-notice";
import { AutomationGroup, AutomationRow } from "./automation-group";
import type { AutomationFilters } from "./automation-group";

const destinations = [
  { label: "Spam", value: "spam" },
  { label: "Trash", value: "trash" },
] as const;

export const GmailSenderRules = ({
  filters,
  mailboxId,
}: {
  filters: AutomationFilters;
  mailboxId: string;
}) => {
  const { list, mutation } = useGmailSenderRules(mailboxId);
  const [open, setOpen] = useState(false);
  if (list.isError) {
    return (
      <ActionNotice
        message="Could not load sender rules."
        onRetry={() => void list.refetch()}
        pending={list.isFetching}
      />
    );
  }
  return (
    <AutomationGroup
      action={
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!mutation.isPending) {
              setOpen(next);
            }
          }}
        >
          <DialogTrigger
            render={<Button size="sm" variant="secondary" />}
            disabled={!list.data}
          >
            <Icon aria-hidden icon={Add01Icon} />
            New rule
          </DialogTrigger>
          <DialogContent>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const sender = data.get("sender");
                const action = data.get("action");
                if (
                  typeof sender === "string" &&
                  (action === "spam" || action === "trash")
                ) {
                  mutation.mutate(
                    { action, sender },
                    {
                      onSuccess: () => {
                        setOpen(false);
                      },
                    }
                  );
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>New sender rule</DialogTitle>
                <DialogDescription>
                  Only future messages in {list.data?.emailAddress} will move.
                </DialogDescription>
              </DialogHeader>
              <DialogBody spacing="3">
                <Field>
                  <FieldLabel>From</FieldLabel>
                  <Input
                    name="sender"
                    type="email"
                    placeholder="sender@example.com"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel>Move to</FieldLabel>
                  <Select
                    items={destinations}
                    name="action"
                    defaultValue="spam"
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectList>
                        {destinations.map(({ label, value }) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectList>
                    </SelectContent>
                  </Select>
                </Field>
              </DialogBody>
              <DialogFooter>
                <DialogCloseButton disabled={mutation.isPending}>
                  Cancel
                </DialogCloseButton>
                <Button type="submit" pending={mutation.isPending}>
                  Create rule
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      }
      description="Move new mail from specific addresses to Spam or Trash without using AI."
      empty={
        <Text className="my-2" size="sm" tone="muted">
          {list.isPending ? "Loading sender rules…" : "No sender rules yet."}
        </Text>
      }
      filters={filters}
      getSearchText={({ action, sender }) =>
        `${sender} ${action} ${action === "spam" ? "blocked" : ""}`
      }
      isEnabled={() => true}
      items={list.data?.rules ?? []}
      noun="sender rules"
      title="Sender rules"
    >
      {(rule) => (
        <AutomationRow
          key={rule.id}
          condition="New messages"
          controls={
            <Button
              aria-label={`Remove rule for ${rule.sender}`}
              disabled={mutation.isPending}
              onClick={() => {
                mutation.mutate(rule);
              }}
              size="sm"
              variant="ghost"
            >
              {rule.action === "spam" ? "Unblock" : "Remove"}
            </Button>
          }
          effect={rule.action === "spam" ? "Move to Spam" : "Move to Trash"}
          leading={<Icon aria-hidden icon={Mail01Icon} tone="muted" />}
          name={rule.sender}
        />
      )}
    </AutomationGroup>
  );
};
