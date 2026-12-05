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
  <div className="mt-6 space-y-5">
    <p className="text-center text-body-sm text-muted-fg">
      Actions handle new mail as it arrives. Add any of these, or skip for now.
    </p>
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
      <p className="text-center text-body-sm text-muted-fg">
        For <span className="break-all text-fg">{mailbox.emailAddress}</span>
      </p>
    )}
    <fieldset className="space-y-1">
      <legend className="sr-only">Starter actions</legend>
      {starterMailActions.map((preset) => {
        const available = preset.mode !== "draft" || mailbox.canDraft;
        const checked = available && presetIds.includes(preset.id);
        const inputId = `onboarding-starter-${preset.id}`;
        return (
          <label
            className="flex cursor-default items-start gap-3 py-1.5"
            htmlFor={inputId}
            key={preset.id}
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
              <span className="mt-0.5 block text-body-sm text-muted-fg">
                {available
                  ? preset.description
                  : "Requires an inbox only you can access."}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  </div>
);
