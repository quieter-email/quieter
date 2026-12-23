import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";

export const withProductionMailboxOperation = async <T>(
  mailboxId: string,
  run: () => Promise<T>,
  actorUserId?: string,
  procedure?: string
): Promise<T> => {
  if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
    return await run();
  }
  const { withPersonalGmailOperation } = await import("./ownership");
  return await withPersonalGmailOperation(
    { actorUserId, mailboxId, procedure, source: "production" },
    run
  );
};

export const productionMailboxTask =
  <
    Input extends { mailboxId: string } & (
      | { userId: string }
      | { context: { userId: string } }
    ),
    Result,
  >(
    run: (input: Input) => Promise<Result>
  ) =>
  async (input: Input) =>
    await withProductionMailboxOperation(
      input.mailboxId,
      async () => await run(input),
      "userId" in input ? input.userId : input.context.userId
    );

const tryProductionOperation = async <T>(
  mailboxId: string,
  run: () => Promise<T>
): Promise<T | undefined> => {
  let started = false;
  try {
    return await withProductionMailboxOperation(mailboxId, async () => {
      started = true;
      return await run();
    });
  } catch (error) {
    if (started || !(error instanceof ORPCError && error.code === "CONFLICT")) {
      throw error;
    }
    return undefined;
  }
};

// Opening mail must still work when the other app owns learning and classification.
export const withMailboxReadEffects = async (
  mailboxId: string,
  run: () => Promise<unknown>
) => {
  await tryProductionOperation(mailboxId, run);
};

// An alarm may already be in flight when a switch is requested. Leave its work unclaimed.
export const productionMailboxWake =
  <Input extends { mailboxId: string }>(
    run: (input: Input) => Promise<{ nextWakeAt: number | null }>
  ) =>
  async (input: Input) =>
    (await tryProductionOperation(
      input.mailboxId,
      async () => await run(input)
    )) ?? { nextWakeAt: Date.now() + 60_000 };

// Personal sends need an interactive confirmation. Timers and bulk work
// cannot be started in the restricted inbox.
export const unsupportedPersonalTool = ({
  id,
  effect,
}: {
  id: string;
  effect: string;
}) =>
  effect === "send" ||
  [
    "create_reminder",
    "snooze",
    "prepare_bulk_mail",
    "stop_bulk_mail",
    "quieter_reminders_accept_suggestion",
    "quieter_reminders_create",
    "quieter_reminders_change",
    "quieter_scheduled_sends_reschedule",
  ].includes(id);
