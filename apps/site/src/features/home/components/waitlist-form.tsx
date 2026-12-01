import { waitlistOutcomeMessage } from "@quieter/app/lib/waitlist-outcome";
import type {
  WaitlistFormSource,
  WaitlistOutcome,
} from "@quieter/app/lib/waitlist-outcome";
import { appFetch } from "@quieter/app/runtime";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Field, FieldLabel } from "@quieter/ui/field";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { useState } from "react";
import type { SubmitEvent } from "react";

import { WaitlistSubmitIcon } from "./waitlist-submit-icon";

export const WaitlistForm = ({
  className,
  initialOutcome,
  source,
}: {
  className?: string;
  initialOutcome?: WaitlistOutcome;
  source: WaitlistFormSource;
}) => {
  const [outcome, setOutcome] = useState(initialOutcome);
  const [pending, setPending] = useState(false);
  const fieldId = `${source}-waitlist-email`;
  const statusId = `${source}-waitlist-status`;

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    setPending(true);
    setOutcome(undefined);
    try {
      const response = await appFetch("/api/waitlist", {
        body,
        headers: { accept: "application/json" },
        method: "POST",
      });
      if (response.status === 429) {
        setOutcome({
          retryAfter: response.headers.get("retry-after"),
          status: "limited",
        });
        return;
      }
      if (response.status === 400) {
        setOutcome({ status: "invalid" });
        return;
      }
      const result: unknown = await response.json();
      const status =
        typeof result === "object" && result !== null && "status" in result
          ? result.status
          : null;
      if (response.ok && status === "accepted") {
        form.reset();
        setOutcome({ status: "accepted" });
      } else if (response.status === 503 && status === "closed") {
        setOutcome({ status: "closed" });
      } else {
        setOutcome({ status: "failed" });
      }
    } catch {
      setOutcome({ status: "failed" });
    } finally {
      setPending(false);
    }
  };

  let iconState: "idle" | "loading" | "success" | "error" = "idle";
  if (pending) {
    iconState = "loading";
  } else if (outcome !== undefined) {
    iconState = outcome.status === "accepted" ? "success" : "error";
  }

  return (
    <form
      action="/api/waitlist"
      className={cn("grid w-full max-w-sm gap-2", className)}
      method="post"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
    >
      <input name="source" type="hidden" value={source} />
      <Field>
        <FieldLabel htmlFor={fieldId}>Join the waitlist</FieldLabel>
        {/* oxlint-disable-next-line shadcn/no-restyle -- Documented marketing exception: translucent canvas keeps the waitlist field quiet over atmospheric shaders. */}
        <InputGroup className="bg-canvas/70" size="lg">
          <Input
            aria-describedby={statusId}
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect="off"
            chrome="attached"
            size="lg"
            disabled={pending}
            id={fieldId}
            inputMode="email"
            name="email"
            placeholder="you@example.com"
            required
            type="email"
          />
          <IconButtonTooltip label="Join waitlist">
            <Button
              aria-label="Join waitlist"
              className="mr-0.5"
              disabled={pending}
              size="icon"
              type="submit"
            >
              <WaitlistSubmitIcon state={iconState} />
            </Button>
          </IconButtonTooltip>
        </InputGroup>
      </Field>
      <output className="text-body-sm" id={statusId}>
        {pending
          ? "Joining the waitlist…"
          : outcome && waitlistOutcomeMessage(outcome)}
      </output>
    </form>
  );
};
