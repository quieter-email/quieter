import type { RouterOutputs } from "@quieter/orpc";
import { starterMailActions } from "@quieter/orpc/mail-agent/contracts";
import type { StarterMailActionId } from "@quieter/orpc/mail-agent/contracts";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import { Field, FieldLabel } from "@quieter/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";

import { StepReveal } from "./step-reveal";

type StarterActionMailbox = NonNullable<
  RouterOutputs["onboarding"]["getState"]
>["starterActionMailboxes"][number];

export const StarterActionsStep = ({
  mailbox,
  mailboxes,
  onMailboxChange,
  onTogglePreset,
  presetIds,
}: {
  mailbox: StarterActionMailbox;
  mailboxes: StarterActionMailbox[];
  onMailboxChange: (mailboxId: string) => void;
  onTogglePreset: (presetId: StarterMailActionId) => void;
  presetIds: StarterMailActionId[];
}) => (
  <>
    <StepReveal index={2}>
      {mailboxes.length > 1 ? (
        <Field>
          <FieldLabel htmlFor="onboarding-starter-mailbox">Mailbox</FieldLabel>
          <Select
            items={mailboxes.map(({ emailAddress, id }) => ({
              label: emailAddress,
              value: id,
            }))}
            onValueChange={(id) => {
              if (id !== null) {
                onMailboxChange(id);
              }
            }}
            value={mailbox.id}
          >
            <SelectTrigger id="onboarding-starter-mailbox">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {mailboxes.map(({ emailAddress, id }) => (
                <SelectItem key={id} value={id}>
                  {emailAddress}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : (
        <p className="text-center text-body-sm break-all text-muted-fg">
          {mailbox.emailAddress}
        </p>
      )}
    </StepReveal>
    <fieldset className="mt-4 space-y-1">
      <legend className="sr-only">Starter actions</legend>
      {starterMailActions.map((preset, index) => {
        const available = preset.mode !== "draft" || mailbox.canDraft;
        const checked = available && presetIds.includes(preset.id);
        const inputId = `onboarding-starter-${preset.id}`;
        return (
          <StepReveal index={3 + index} key={preset.id}>
            <label
              className="flex cursor-default items-start gap-3 py-1.5"
              htmlFor={inputId}
            >
              <Checkbox
                checked={checked}
                className="mt-0.5"
                disabled={!available}
                id={inputId}
                onCheckedChange={() => {
                  onTogglePreset(preset.id);
                }}
              >
                <CheckboxIndicator />
              </Checkbox>
              <span
                className={cn("min-w-0 flex-1", { "opacity-50": !available })}
              >
                <span
                  className={cn("block text-body transition-colors", {
                    "text-fg": checked,
                    "text-muted-fg": !checked,
                  })}
                >
                  {preset.title}
                </span>
                {available ? null : (
                  <span className="mt-0.5 block text-body-sm text-muted-fg">
                    Requires an inbox only you can access.
                  </span>
                )}
              </span>
            </label>
          </StepReveal>
        );
      })}
    </fieldset>
  </>
);
