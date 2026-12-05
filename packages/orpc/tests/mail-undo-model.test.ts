import { mailUndoInputSchema } from "@quieter/mail/undo";
import { describe, expect, test } from "vite-plus/test";

import {
  admitMailUndo,
  bindMailUndoRehide,
  createMailUndoCutoff,
  getMailUndoReceipt,
  mailUndoAdmissionSchema,
  mailUndoAttemptSchema,
  mailUndoNativePlacementSchema,
  mailUndoOriginalSchema,
  mailUndoPlanSchema,
  mailUndoRehideBindingSchema,
  mailUndoPlanningSchema,
  planMailUndo,
} from "../src/mail/undo-model";
import type { MailUndoOriginal } from "../src/mail/undo-model";

const operationId = "00000000-0000-4000-8000-000000000001";
const intentToken = "00000000-0000-4000-8000-000000000002";
const phaseId = "00000000-0000-4000-8000-000000000003";
const attemptId = "00000000-0000-4000-8000-000000000004";
const scheduleId = "00000000-0000-4000-8000-000000000005";
const newerIntent = "00000000-0000-4000-8000-000000000006";
const returnPlacementId = "00000000-0000-4000-8000-000000000009";
const nativePlacement = {
  actorUserId: "actor",
  mailboxId: "mailbox",
  operationId,
  placement: "done",
  requestId: "native-forward-request",
  sequence: "90071992547409931234",
  status: "applied",
  threadId: "thread",
};
const newHidePlacement = {
  ...nativePlacement,
  operationId: "00000000-0000-4000-8000-000000000007",
  requestId: "00000000-0000-4000-8000-000000000008",
  sequence: "90071992547409931239",
};
const admittedAt = "2026-11-16T12:00:00.000Z";
const now = "2026-11-16T12:00:01.000Z";
const authority = {
  actorUserId: "actor",
  canWrite: true,
  mailboxId: "mailbox",
};
const originalFields = {
  actorUserId: "actor",
  admittedAt,
  cutoff: createMailUndoCutoff({ admittedAt, previousReturnAt: null }),
  mailboxId: "mailbox",
  operationId,
  threadId: "thread",
};
const readEffect = {
  after: true,
  before: false,
  facet: "read",
  intentToken,
  messageId: "message",
  outcome: {
    proof: { kind: "managed-revision", revision: "90071992547409931234" },
    status: "acknowledged",
  },
  phaseId,
};
const destinationEffect = {
  ...readEffect,
  after: { kind: "managed", value: "done" },
  before: { kind: "managed", value: "inbox" },
  facet: "destination",
};
const currentMessage = {
  destination: { kind: "managed", value: "done" },
  destinationIntentToken: intentToken,
  mailboxId: "mailbox",
  messageId: "message",
  read: true,
  readIntentToken: intentToken,
  source: {
    destinationRevision: "90071992547409931234",
    kind: "managed-revision",
    readRevision: "90071992547409931234",
  },
  threadId: "thread",
};

const messageOriginal = (effects: unknown[] = [readEffect]): MailUndoOriginal =>
  mailUndoOriginalSchema.parse({
    ...originalFields,
    kind: "message",
    proof: { effects },
  });

const admission = (original: MailUndoOriginal) =>
  mailUndoAdmissionSchema.parse({
    actorUserId: "actor",
    attemptId,
    authority,
    existingAttempt: null,
    mailboxId: "mailbox",
    now,
    original,
    receiptId: `${original.kind}:${original.operationId}`,
  });

const planning = (original: MailUndoOriginal) => {
  const accepted = admitMailUndo(admission(original));
  if (accepted.kind !== "accepted") {
    throw new Error("The fixture must admit an inverse.");
  }
  const schedule = original.kind === "snooze" ? original.proof?.after : null;
  const returning =
    original.kind === "snooze" && original.proof?.command === "return-now";
  return mailUndoPlanningSchema.parse({
    actorUserId: "actor",
    attempt: accepted.attempt,
    authority,
    currentMessages: [
      {
        ...currentMessage,
        destination: { kind: "managed", value: returning ? "inbox" : "done" },
      },
    ],
    currentSchedule: schedule
      ? {
          incomingMessageIds: schedule.knownIncomingMessageIds,
          mailboxId: "mailbox",
          schedule,
          threadId: "thread",
        }
      : null,
    latestPlacement:
      original.kind === "snooze" && original.proof
        ? original.proof.placementPredecessor
        : {
            ...nativePlacement,
            actorUserId: original.actorUserId,
            mailboxId: original.mailboxId,
            operationId: original.operationId,
            sequence:
              original.kind === "placement" && original.proof
                ? original.proof.acceptedSequence
                : nativePlacement.sequence,
            threadId: original.threadId,
          },
    mailboxId: "mailbox",
    now,
    original,
  });
};

const snoozeOriginal = (
  command: "snooze" | "reschedule" | "cancel" | "return-now",
  previousStatus: "active" | "suspended" = "active",
  previousReturnAt = "2026-11-16T12:30:00.000Z"
): MailUndoOriginal => {
  const previous = {
    hiddenMessageIds: ["message"],
    hideOperationId: phaseId,
    id: scheduleId,
    knownIncomingMessageIds: ["message"],
    returnAt: previousReturnAt,
    status: previousStatus,
    timeZone: "Europe/London",
    version: "90071992547409931231",
  };
  const after = {
    ...previous,
    returnAt:
      command === "reschedule" ? "2026-11-16T13:00:00.000Z" : previous.returnAt,
    status: {
      cancel: "cancelled",
      reschedule: "active",
      "return-now": "returned",
      snooze: previousStatus,
    }[command],
    version: "90071992547409931232",
  };
  const common = {
    after,
    command,
    completion: "acknowledged",
    placementPredecessor: {
      ...nativePlacement,
      operationId: command === "return-now" ? returnPlacementId : phaseId,
      placement: command === "return-now" ? "inbox" : "done",
    },
  };
  let proof;
  if (command === "snooze") {
    proof = { ...common, effects: [destinationEffect] };
  } else if (command === "return-now") {
    proof = {
      ...common,
      effects: [
        {
          ...destinationEffect,
          after: destinationEffect.before,
          before: destinationEffect.after,
        },
      ],
      previous,
    };
  } else {
    proof = {
      ...common,
      guards: [{ ...destinationEffect, before: destinationEffect.after }],
      previous,
    };
  }
  return mailUndoOriginalSchema.parse({
    ...originalFields,
    cutoff: createMailUndoCutoff({
      admittedAt,
      previousReturnAt: command === "snooze" ? null : previousReturnAt,
    }),
    kind: "snooze",
    proof,
  });
};

describe("Undo public boundary", () => {
  test("accepts only opaque originals, deduplicates retries, and rejects forged authority or inverse payloads", () => {
    const request = {
      mailboxId: "mailbox",
      receipts: [`message:${operationId}`, `message:${operationId}`],
    };
    expect(mailUndoInputSchema.parse(request).receipts).toHaveLength(1);
    expect(
      mailUndoInputSchema.safeParse({ ...request, actorUserId: "other" })
        .success
    ).toBeFalsy();
    expect(
      mailUndoInputSchema.safeParse({
        ...request,
        before: false,
        messageIds: ["message"],
      }).success
    ).toBeFalsy();
    expect(
      mailUndoInputSchema.safeParse({
        ...request,
        receipts: [`read:${operationId}`],
      }).success
    ).toBeFalsy();
    expect(
      mailUndoInputSchema.safeParse({
        ...request,
        receipts: ["message:forged"],
      }).success
    ).toBeFalsy();
    expect(
      mailUndoInputSchema.safeParse({
        ...request,
        receipts: Array.from({ length: 1001 }, () => request.receipts[0]),
      }).success
    ).toBeFalsy();
  });
});

describe("Undo admission and durable identity", () => {
  test("binds actor, mailbox, current authority, and exact original reference", () => {
    const input = admission(messageOriginal());
    expect(
      admitMailUndo({
        ...input,
        actorUserId: "other",
        authority: { ...authority, actorUserId: "other" },
      })
    ).toMatchObject({ kind: "blocked" });
    expect(
      admitMailUndo({
        ...input,
        authority: { ...authority, mailboxId: "other" },
        mailboxId: "other",
      })
    ).toMatchObject({ kind: "blocked" });
    expect(
      admitMailUndo({ ...input, authority: { ...authority, canWrite: false } })
    ).toMatchObject({ kind: "blocked", reason: "denied" });
    expect(
      admitMailUndo({ ...input, receiptId: `placement:${operationId}` })
    ).toMatchObject({ kind: "blocked" });
  });

  test("retains one logical inverse after expiry and predecessor deletion without replaying across scopes", () => {
    const input = admission(messageOriginal());
    const accepted = admitMailUndo(input);
    expect(accepted.kind).toBe("accepted");
    if (accepted.kind !== "accepted") {
      throw new Error("Expected accepted inverse.");
    }
    const later = { ...input, now: "2026-11-16T12:01:00.000Z" };
    expect(admitMailUndo(later)).toMatchObject({
      kind: "blocked",
      reason: "expired",
    });
    const retained = mailUndoAttemptSchema.parse({
      ...accepted.attempt,
      liveOriginalOperationId: null,
    });
    const replay = { ...later, existingAttempt: retained, original: null };
    expect(admitMailUndo(replay)).toMatchObject({
      attempt: { id: accepted.attempt.id },
      kind: "replay",
    });
    expect(
      admitMailUndo({
        ...replay,
        actorUserId: "other",
        authority: { ...authority, actorUserId: "other" },
      })
    ).toMatchObject({ kind: "blocked", reason: "denied" });
    expect(
      admitMailUndo({
        ...replay,
        authority: { ...authority, mailboxId: "other" },
        mailboxId: "other",
      })
    ).toMatchObject({ kind: "blocked", reason: "denied" });
  });

  test("does not infer acknowledgement from matching source state or historical receipts", () => {
    const observed = messageOriginal([
      { ...readEffect, outcome: { status: "observed-applied" } },
    ]);
    const historical = mailUndoOriginalSchema.parse({
      ...messageOriginal(),
      proof: null,
    });
    expect(getMailUndoReceipt({ now, original: observed })).toBeNull();
    expect(getMailUndoReceipt({ now, original: historical })).toBeNull();
    expect(admitMailUndo(admission(observed))).toMatchObject({
      kind: "blocked",
      reason: "unavailable",
    });
  });

  test("keeps the original admission cutoff immutable and rejects unnormalized revisions", () => {
    const original = messageOriginal();
    expect(
      mailUndoOriginalSchema.safeParse({
        ...original,
        cutoff: "2026-11-16T13:00:00.000Z",
      }).success
    ).toBeFalsy();
    expect(
      mailUndoOriginalSchema.safeParse({
        ...original,
        proof: {
          effects: [
            {
              ...readEffect,
              outcome: {
                proof: { kind: "managed-revision", revision: "01" },
                status: "acknowledged",
              },
            },
          ],
        },
      }).success
    ).toBeFalsy();
  });
});

describe("exact compensation ownership", () => {
  test("retains selected no-ops while compensating only the acknowledged changed subset", () => {
    const original = messageOriginal([
      readEffect,
      {
        ...readEffect,
        before: true,
        messageId: "already-read",
        outcome: { status: "unchanged" },
      },
      {
        ...readEffect,
        messageId: "unknown",
        outcome: { status: "submitting" },
      },
    ]);
    const result = planMailUndo(planning(original));
    expect(result.plan?.effects).toMatchObject([
      { messageId: "message", read: false },
    ]);
    expect(result.plan?.effects).toHaveLength(1);
    expect(result.items).toContainEqual(
      expect.objectContaining({
        messageIds: ["already-read"],
        status: "unchanged",
      })
    );
    expect(result.items).toContainEqual(
      expect.objectContaining({ messageIds: ["unknown"], status: "uncertain" })
    );
    expect(getMailUndoReceipt({ now, original })).not.toBeNull();
  });

  test.each([
    { destinationIntentToken: newerIntent },
    {
      source: {
        ...currentMessage.source,
        destinationRevision: "90071992547409931235",
      },
    },
    { mailboxId: "another-mailbox" },
  ])(
    "rejects a newer destination intent, native ABA, or reassociated resource %o",
    (change) => {
      const input = planning(messageOriginal([destinationEffect]));
      const result = planMailUndo(
        mailUndoPlanningSchema.parse({
          ...input,
          currentMessages: [{ ...currentMessage, ...change }],
        })
      );
      expect(result.plan).toBeNull();
      expect(result.items).toMatchObject([{ status: "changed" }]);
    }
  );

  test("keeps read and destination revisions independent and rechecks authority before work", () => {
    const input = planning(messageOriginal());
    const changedDestination = {
      ...currentMessage,
      destinationIntentToken: newerIntent,
      source: {
        ...currentMessage.source,
        destinationRevision: "90071992547409931235",
      },
    };
    expect(
      planMailUndo(
        mailUndoPlanningSchema.parse({
          ...input,
          currentMessages: [changedDestination],
        })
      ).plan?.effects
    ).toHaveLength(1);
    expect(
      planMailUndo({ ...input, authority: { ...authority, canWrite: false } })
        .plan
    ).toBeNull();
    expect(
      planMailUndo({ ...input, now: "2026-11-16T12:01:00.000Z" }).plan?.effects
    ).toHaveLength(1);
  });

  test("uses the acknowledged Gmail resource history and protected delta without accepting a broad label snapshot", () => {
    const gmailEffect = {
      ...destinationEffect,
      after: { inbox: false, kind: "gmail", spam: true, trash: false },
      before: { inbox: true, kind: "gmail", spam: false, trash: false },
      outcome: {
        proof: {
          acknowledgedAt: admittedAt,
          historyId: "90071992547409931234",
          kind: "gmail-acknowledged-snapshot",
          snapshotAt: now,
        },
        status: "acknowledged",
      },
    };
    const original = messageOriginal([gmailEffect]);
    const input = planning(original);
    const current = {
      ...currentMessage,
      destination: gmailEffect.after,
      source: {
        historyId: "90071992547409931234",
        kind: "gmail-fresh-snapshot",
        observedAt: now,
      },
    };
    const matching = planMailUndo(
      mailUndoPlanningSchema.parse({ ...input, currentMessages: [current] })
    );
    expect(matching.plan?.effects).toMatchObject([
      { destination: gmailEffect.before, messageId: "message" },
    ]);
    expect(
      planMailUndo(
        mailUndoPlanningSchema.parse({
          ...input,
          currentMessages: [
            {
              ...current,
              source: { ...current.source, historyId: "90071992547409931235" },
            },
          ],
        })
      ).plan
    ).toBeNull();
    expect(
      mailUndoOriginalSchema.safeParse({
        ...original,
        proof: {
          effects: [
            {
              ...gmailEffect,
              before: {
                ...gmailEffect.before,
                customLabels: ["private-label"],
              },
            },
          ],
        },
      }).success
    ).toBeFalsy();
  });

  test("Done compensation never expands to untouched or freshly loaded history", () => {
    const original = mailUndoOriginalSchema.parse({
      ...originalFields,
      kind: "placement",
      proof: {
        acceptedSequence: "90071992547409931234",
        effects: [destinationEffect],
      },
    });
    const input = planning(original);
    input.currentMessages.push({
      ...input.currentMessages[0],
      messageId: "untouched-old-message",
    });
    const result = planMailUndo(input);
    expect(result.plan?.effects).toHaveLength(1);
    expect(result.plan?.effects).toMatchObject([{ messageId: "message" }]);
    expect(
      planMailUndo({
        ...input,
        latestPlacement: input.latestPlacement && {
          ...input.latestPlacement,
          sequence: "90071992547409931235",
        },
      }).plan
    ).toBeNull();
  });

  test("never rebuilds or resends an inverse whose native phase is uncertain", () => {
    const input = planning(messageOriginal());
    const result = planMailUndo(input);
    const attempt = mailUndoAttemptSchema.parse({
      ...input.attempt,
      items: result.items.map((item) => ({
        ...item,
        code: "unknown",
        message: "Await confirmation.",
        status: "uncertain",
      })),
      state: "uncertain",
    });
    expect(planMailUndo({ ...input, attempt })).toMatchObject({
      items: [{ replayed: true, status: "uncertain" }],
      plan: null,
    });
    for (const state of ["submitting", "uncertain", "completed"]) {
      expect(
        mailUndoAttemptSchema.safeParse({ ...attempt, items: [], state })
          .success
      ).toBeFalsy();
    }
  });
});

const rehideBinding = () => {
  const result = planMailUndo(
    planning(snoozeOriginal("return-now", "suspended"))
  );
  return mailUndoRehideBindingSchema.parse({
    latestPlacement: newHidePlacement,
    outcome: {
      acknowledgedMessageIds: ["message"],
      actorUserId: "actor",
      mailboxId: "mailbox",
      operationId: "00000000-0000-4000-8000-000000000007",
      placement: "done",
      requestId: "00000000-0000-4000-8000-000000000008",
      requestedMessageIds: ["message"],
      sequence: newHidePlacement.sequence,
      status: "acknowledged",
      threadId: "thread",
    },
    phase: { attemptId, requestId: "00000000-0000-4000-8000-000000000008" },
    plan: result.plan,
  });
};

describe("Snooze semantic restoration", () => {
  test("Return now retains the full native predecessor and refuses superseding placement", () => {
    const input = planning(snoozeOriginal("return-now"));
    const { original } = input;
    if (
      original.kind !== "snooze" ||
      !original.proof ||
      input.latestPlacement === null
    ) {
      throw new Error("Expected a captured native predecessor.");
    }
    const { plan } = planMailUndo(input);
    expect(plan).toMatchObject({
      expectedPlacement: original.proof.placementPredecessor,
    });
    expect(mailUndoPlanSchema.safeParse(plan).success).toBeTruthy();
    for (const status of ["submitting", "applied"] as const) {
      expect(
        planMailUndo({
          ...input,
          latestPlacement: {
            ...input.latestPlacement,
            operationId: newerIntent,
            sequence: (BigInt(input.latestPlacement.sequence) + 1n).toString(),
            status,
          },
        })
      ).toMatchObject({ items: [{ status: "changed" }], plan: null });
    }
    for (const change of [
      { sequence: "90071992547409931235" },
      { actorUserId: "another-writer" },
      { mailboxId: "another-mailbox" },
      { placement: "done" },
      { status: "failed" },
    ]) {
      const latestPlacement = mailUndoNativePlacementSchema.parse({
        ...input.latestPlacement,
        ...change,
      });
      expect(planMailUndo({ ...input, latestPlacement }).plan).toBeNull();
    }
    expect(planMailUndo({ ...input, latestPlacement: null }).plan).toBeNull();
  });

  test("rescheduling preserves a currently authorized different writer's native hide owner", () => {
    for (const previousStatus of ["active", "suspended"] as const) {
      const original = snoozeOriginal("reschedule", previousStatus);
      if (original.kind !== "snooze" || !original.proof) {
        throw new Error("Expected Snooze proof.");
      }
      const captured = mailUndoOriginalSchema.parse({
        ...original,
        proof: {
          ...original.proof,
          placementPredecessor: {
            ...original.proof.placementPredecessor,
            actorUserId: "previous-authorized-writer",
          },
        },
      });
      const result = planMailUndo(planning(captured));
      expect(result.plan).toMatchObject({
        expectedPlacement: { actorUserId: "previous-authorized-writer" },
        restoration: {
          kind: "restore",
          schedule: { hideOperationId: phaseId, status: previousStatus },
        },
      });
      expect(mailUndoPlanSchema.safeParse(result.plan).success).toBeTruthy();
    }
  });

  test("Return now rejects missing or contradictory native proof and plan ownership", () => {
    const original = snoozeOriginal("return-now");
    if (original.kind !== "snooze" || !original.proof) {
      throw new Error("Expected Snooze proof.");
    }
    const { placementPredecessor, ...legacy } = original.proof;
    expect(
      mailUndoOriginalSchema.safeParse({ ...original, proof: legacy }).success
    ).toBeFalsy();
    for (const change of [
      { mailboxId: "other" },
      { operationId },
      { status: "pending" },
      { placement: "done" },
      { operationId: phaseId },
      { actorUserId: "other" },
    ]) {
      expect(
        mailUndoOriginalSchema.safeParse({
          ...original,
          proof: {
            ...original.proof,
            placementPredecessor: { ...placementPredecessor, ...change },
          },
        }).success
      ).toBeFalsy();
    }
    const { plan } = planMailUndo(planning(original));
    if (plan?.kind !== "snooze") {
      throw new Error("Expected a complete Snooze plan.");
    }
    const { expectedPlacement, ...legacyPlan } = plan;
    expect(mailUndoPlanSchema.safeParse(legacyPlan).success).toBeFalsy();
    for (const change of [
      { mailboxId: "other" },
      { status: "uncertain" },
      { placement: "done" },
    ]) {
      expect(
        mailUndoPlanSchema.safeParse({
          ...plan,
          expectedPlacement: { ...expectedPlacement, ...change },
        }).success
      ).toBeFalsy();
    }
  });

  test("restores suspension after an authorized reschedule with an unchanged deadline", () => {
    const resumed = snoozeOriginal("reschedule", "suspended");
    if (resumed.kind !== "snooze" || resumed.proof?.command !== "reschedule") {
      throw new Error("Expected a rescheduled Snooze.");
    }
    const original = mailUndoOriginalSchema.parse({
      ...resumed,
      proof: {
        ...resumed.proof,
        after: {
          ...resumed.proof.after,
          returnAt: resumed.proof.previous.returnAt,
        },
      },
    });
    expect(getMailUndoReceipt({ now, original })).not.toBeNull();
    const result = planMailUndo(planning(original));
    expect(result.plan).toMatchObject({
      effects: [],
      kind: "snooze",
      restoration: { kind: "restore", schedule: { status: "suspended" } },
    });
    if (!result.plan || result.plan.kind !== "snooze") {
      throw new Error("Expected a Snooze compensation plan.");
    }
    expect(BigInt(result.plan.nextVersion)).toBeGreaterThan(
      BigInt(result.plan.expectedVersion)
    );
  });

  test("allows cancellation to retain an older acknowledged hide without claiming a new destination effect", () => {
    const managedOriginal = snoozeOriginal("cancel");
    if (
      managedOriginal.kind !== "snooze" ||
      !managedOriginal.proof ||
      !("guards" in managedOriginal.proof)
    ) {
      throw new Error("Expected a schedule-only action.");
    }
    const hidden = { inbox: false, kind: "gmail", spam: false, trash: false };
    const original = mailUndoOriginalSchema.parse({
      ...managedOriginal,
      proof: {
        ...managedOriginal.proof,
        guards: [
          {
            ...destinationEffect,
            after: hidden,
            before: hidden,
            outcome: {
              proof: {
                acknowledgedAt: "2026-11-16T11:00:00.000Z",
                historyId: "90071992547409931234",
                kind: "gmail-acknowledged-snapshot",
                snapshotAt: "2026-11-16T11:00:01.000Z",
              },
              status: "acknowledged",
            },
          },
        ],
      },
    });
    const input = planning(original);
    const current = {
      ...currentMessage,
      destination: hidden,
      source: {
        historyId: "90071992547409931234",
        kind: "gmail-fresh-snapshot",
        observedAt: now,
      },
    };
    expect(getMailUndoReceipt({ now, original })).not.toBeNull();
    expect(
      planMailUndo(
        mailUndoPlanningSchema.parse({ ...input, currentMessages: [current] })
      )
    ).toMatchObject({ plan: { effects: [], kind: "snooze" } });
    expect(
      planMailUndo(
        mailUndoPlanningSchema.parse({
          ...input,
          currentMessages: [
            {
              ...current,
              source: {
                ...current.source,
                historyId: "90071992547409931235",
              },
            },
          ],
        })
      ).plan
    ).toBeNull();
  });

  test("rejects Return now restoration after a new reply without a terminal version change", () => {
    const input = planning(snoozeOriginal("return-now"));
    if (!input.currentSchedule) {
      throw new Error("Expected current schedule.");
    }
    input.currentSchedule.incomingMessageIds.push("new-reply");
    expect(planMailUndo(input)).toMatchObject({
      items: [{ status: "changed" }],
      plan: null,
    });
  });

  test("bounds admission by the earlier old deadline and refuses late restoration under an already accepted identity", () => {
    const original = snoozeOriginal(
      "cancel",
      "active",
      "2026-11-16T12:00:08.000Z"
    );
    const input = planning(original);
    const later = "2026-11-16T12:00:09.000Z";
    expect(admitMailUndo({ ...admission(original), now: later })).toMatchObject(
      { kind: "blocked", reason: "expired" }
    );
    expect(planMailUndo({ ...input, now: later }).plan).toBeNull();
  });

  test("rejects newer placement after a schedule-only change and rejects fabricated returned sets", () => {
    const input = planning(snoozeOriginal("cancel"));
    input.currentMessages[0] = {
      ...input.currentMessages[0],
      destinationIntentToken: newerIntent,
    };
    expect(planMailUndo(input).plan).toBeNull();
    const original = snoozeOriginal("return-now");
    expect(
      mailUndoOriginalSchema.safeParse({
        ...original,
        proof: original.proof && {
          ...original.proof,
          effects: [{ ...destinationEffect, messageId: "unrelated" }],
        },
      }).success
    ).toBeFalsy();
  });
});

describe("Return now Undo hide ownership", () => {
  test("materializes only the actual new acknowledged receipt while leaving its persisted plan ownerless", () => {
    const input = rehideBinding();
    if (
      input.plan.restoration.kind !== "rehide" ||
      input.outcome.status !== "acknowledged"
    ) {
      throw new Error("Expected rehide evidence.");
    }
    Object.freeze(input.plan.restoration.template);
    Object.freeze(input.plan.restoration);
    Object.freeze(input.plan);
    const result = bindMailUndoRehide(input);
    expect(result.kind).toBe("bound");
    if (result.kind !== "bound") {
      throw new Error("Expected a newly bound schedule.");
    }
    expect(result.schedule.hideOperationId).toBe(input.outcome.operationId);
    expect(result.schedule.hideOperationId).not.toBe(input.phase.requestId);
    expect(result.schedule.status).toBe("suspended");
    expect(result.schedule.hiddenMessageIds).toContain("message");
    expect(input.plan.restoration.template).not.toHaveProperty(
      "hideOperationId"
    );
    expect(bindMailUndoRehide(input)).toMatchObject({
      kind: "bound",
      schedule: { hideOperationId: input.outcome.operationId },
    });
    expect(
      mailUndoPlanSchema.safeParse({
        ...input.plan,
        restoration: {
          ...input.plan.restoration,
          template: {
            ...input.plan.restoration.template,
            hideOperationId: phaseId,
          },
        },
      }).success
    ).toBeFalsy();
  });

  test.each([
    { mailboxId: "another" },
    { requestId: "another" },
    { acknowledgedMessageIds: ["message", "extra"] },
  ])("refuses mismatched native acknowledgement %j", (change) => {
    const input = rehideBinding();
    const changed = mailUndoRehideBindingSchema.parse({
      ...input,
      outcome: { ...input.outcome, ...change },
    });
    expect(bindMailUndoRehide(changed)).toMatchObject({ kind: "blocked" });
  });

  test("refuses another retained attempt and duplicate or empty native sets", () => {
    const input = rehideBinding();
    expect(
      bindMailUndoRehide({
        ...input,
        phase: { ...input.phase, attemptId: operationId },
      })
    ).toMatchObject({ kind: "blocked" });
    for (const field of ["requestedMessageIds", "acknowledgedMessageIds"]) {
      for (const ids of [[], ["message", "message"]]) {
        expect(
          mailUndoRehideBindingSchema.safeParse({
            ...input,
            outcome: { ...input.outcome, [field]: ids },
          }).success
        ).toBeFalsy();
      }
    }
  });

  test("withholds restoration when the destination matches without positive acknowledgement", () => {
    const input = mailUndoRehideBindingSchema.parse({
      ...rehideBinding(),
      outcome: { status: "observed-applied" },
    });
    expect(bindMailUndoRehide(input)).toMatchObject({
      kind: "blocked",
      reason: "unacknowledged",
    });
  });

  test("rehide binding refuses a lost latest owner after the native acknowledgement", () => {
    const input = rehideBinding();
    expect(bindMailUndoRehide(input)).toMatchObject({
      expectedPlacement: newHidePlacement,
      kind: "bound",
    });
    for (const change of [
      { operationId: newerIntent },
      { sequence: "90071992547409931240" },
      { actorUserId: "other" },
      { mailboxId: "other" },
      { threadId: "other" },
      { requestId: "other" },
      { placement: "inbox" },
      { status: "pending" },
      { status: "submitting" },
      { status: "failed" },
      { status: "uncertain" },
      { status: "superseded" },
    ]) {
      const changed = mailUndoRehideBindingSchema.parse({
        ...input,
        latestPlacement: { ...input.latestPlacement, ...change },
      });
      expect(bindMailUndoRehide(changed)).toMatchObject({ kind: "blocked" });
    }
    expect(
      bindMailUndoRehide({ ...input, latestPlacement: null })
    ).toMatchObject({ kind: "blocked" });
  });

  test("rehide receipt must be newer than and distinct from both prior native owners", () => {
    const input = rehideBinding();
    if (input.outcome.status !== "acknowledged") {
      throw new Error("Expected acknowledgement.");
    }
    for (const sequence of ["90071992547409931233", "90071992547409931234"]) {
      const changed = mailUndoRehideBindingSchema.parse({
        ...input,
        latestPlacement: { ...input.latestPlacement, sequence },
        outcome: { ...input.outcome, sequence },
      });
      expect(bindMailUndoRehide(changed)).toMatchObject({ kind: "blocked" });
    }
    for (const id of [phaseId, returnPlacementId]) {
      const changed = mailUndoRehideBindingSchema.parse({
        ...input,
        latestPlacement: { ...input.latestPlacement, operationId: id },
        outcome: { ...input.outcome, operationId: id },
      });
      expect(bindMailUndoRehide(changed)).toMatchObject({ kind: "blocked" });
    }
    for (const sequence of ["bad", "01", 9_007_199_254_740_992]) {
      expect(
        mailUndoRehideBindingSchema.safeParse({
          ...input,
          outcome: { ...input.outcome, sequence },
        }).success
      ).toBeFalsy();
    }
  });

  test("initial retirement never constructs a replacement schedule", () => {
    const { plan } = planMailUndo(planning(snoozeOriginal("snooze")));
    expect(plan).toMatchObject({ restoration: { kind: "retire" } });
    const input = mailUndoRehideBindingSchema.parse({
      ...rehideBinding(),
      plan,
    });
    expect(bindMailUndoRehide(input)).toMatchObject({ kind: "blocked" });
  });
});
