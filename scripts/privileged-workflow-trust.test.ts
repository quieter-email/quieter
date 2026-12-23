import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { describe, expect, test, vi } from "vite-plus/test";
import { isMap, isSeq, parseDocument } from "yaml";

const sdk = parseDocument(
  readFileSync(
    new URL("../.github/workflows/sdk-publish.yml", import.meta.url),
    "utf8"
  )
);
const backfill = parseDocument(
  readFileSync(
    new URL(
      "../.github/workflows/managed-mail-r2-backfill.yml",
      import.meta.url
    ),
    "utf8"
  )
);

const recovery = parseDocument(
  readFileSync(
    new URL(
      "../.github/workflows/personal-gmail-recovery.yml",
      import.meta.url
    ),
    "utf8"
  )
);

describe("privileged workflow trust", () => {
  test.each([
    ["quieter-email/quieter", "refs/heads/prod", true, true],
    ["quieter-email/quieter", "refs/heads/prod", false, false],
    ["quieter-email/quieter", "refs/heads/main", true, false],
    ["quieter-email/quieter", "refs/tags/prod", true, false],
    ["fork/quieter", "refs/heads/prod", true, false],
  ])(
    "restricts Gmail recovery for %s at %s (protected %s)",
    (repository, ref, protectedRef, allowed) => {
      const condition: unknown = recovery.getIn(["jobs", "recover", "if"]);
      if (typeof condition !== "string") {
        throw new TypeError("Missing recovery authorization condition.");
      }
      expect(
        runInNewContext(condition, {
          github: { ref, ref_protected: protectedRef, repository },
        })
      ).toBe(allowed);
    }
  );

  test("requires a manual dispatch with read-only access for Gmail recovery", () => {
    const triggers = recovery.get("on");
    expect(
      isMap(triggers) && triggers.items.map(({ key }) => String(key))
    ).toStrictEqual(["workflow_dispatch"]);
    const permissions = recovery.get("permissions");
    expect(isMap(permissions) && permissions.toJSON()).toStrictEqual({
      actions: "read",
      contents: "read",
    });
    const confirmation = recovery.getIn([
      "on",
      "workflow_dispatch",
      "inputs",
      "reconciled",
    ]);
    expect(isMap(confirmation) && confirmation.toJSON()).toMatchObject({
      default: false,
      type: "boolean",
    });
  });

  test("requires the current production deployment before retiring receipts", async () => {
    const steps = recovery.getIn(["jobs", "recover", "steps"]);
    if (!isSeq(steps)) {
      throw new TypeError("Missing recovery steps.");
    }
    const current = steps.items.findIndex(
      (step) => isMap(step) && step.get("name") === "Require current prod"
    );
    expect(current).toBeGreaterThanOrEqual(0);
    expect(steps.getIn([current, "run"])).toContain(
      'git/ref/heads/prod" --jq .object.sha)" = "$GITHUB_SHA"'
    );
    expect(steps.getIn([current + 1, "if"])).toBe(
      "inputs.operation == 'retire-unknown'"
    );
    expect(steps.getIn([current + 1, "uses"])).toBe(
      "actions/github-script@3a2844b7e9c422d3c10d287c895573f7108da1b3"
    );
    const script: unknown = steps.getIn([current + 1, "with", "script"]);
    if (typeof script !== "string") {
      throw new TypeError("Missing retirement deployment guard script.");
    }
    expect(steps.getIn([current + 2, "run"])).toContain(
      "scripts/recover-personal-gmail.ts"
    );
    const validDeploy = {
      conclusion: "success",
      event: "push",
      head_branch: "prod",
      head_sha: "sha-current",
      id: 101,
      path: ".github/workflows/sst-deploy.yml",
      status: "completed",
      updated_at: "2026-12-23T18:00:00Z",
    };
    const validJob = {
      conclusion: "success",
      name: "Deploy production",
      status: "completed",
      steps: [
        { conclusion: "success", name: "Verify live native web version" },
      ],
    };
    const evaluateGuard = async ({
      deployRuns,
      jobs = [validJob],
      recoveryRuns = [],
    }: {
      deployRuns: unknown[];
      jobs?: unknown[];
      recoveryRuns?: unknown[];
    }) => {
      const listWorkflowRuns = vi.fn<() => void>();
      const listJobsForWorkflowRun = vi.fn<() => void>();
      const paginate = vi.fn<
        (fn: unknown, params: { workflow_id?: string }) => Promise<unknown[]>
      >(async (fn, params) => {
        if (fn === listJobsForWorkflowRun) {
          return await Promise.resolve(jobs);
        }
        return await Promise.resolve(
          params.workflow_id === "web-recovery.yml" ? recoveryRuns : deployRuns
        );
      });
      const execution: unknown = runInNewContext(
        `(async () => { ${script} })()`,
        {
          context: {
            repo: { owner: "quieter-email", repo: "quieter" },
            sha: "sha-current",
          },
          github: {
            paginate,
            rest: { actions: { listJobsForWorkflowRun, listWorkflowRuns } },
          },
        }
      );
      return await Promise.resolve(execution)
        .then(() => "allowed")
        .catch(() => "rejected");
    };
    await expect(
      evaluateGuard({
        deployRuns: [validDeploy],
        recoveryRuns: [
          {
            conclusion: "success",
            created_at: "2026-12-23T17:50:00Z",
            path: ".github/workflows/web-recovery.yml",
            status: "completed",
            updated_at: "2026-12-23T17:55:00Z",
          },
        ],
      })
    ).resolves.toBe("allowed");
    await expect(
      evaluateGuard({
        deployRuns: [
          validDeploy,
          {
            ...validDeploy,
            conclusion: "failure",
            event: "workflow_dispatch",
            id: 102,
            updated_at: "2026-12-23T18:05:00Z",
          },
        ],
      })
    ).resolves.toBe("rejected");
    await expect(
      evaluateGuard({
        deployRuns: [
          validDeploy,
          {
            ...validDeploy,
            conclusion: "cancelled",
            event: "workflow_dispatch",
            id: 104,
            updated_at: validDeploy.updated_at,
          },
        ],
      })
    ).resolves.toBe("rejected");
    await expect(
      evaluateGuard({
        deployRuns: [
          validDeploy,
          {
            ...validDeploy,
            conclusion: null,
            id: 103,
            status: "in_progress",
            updated_at: "2026-12-23T17:59:00Z",
          },
        ],
      })
    ).resolves.toBe("rejected");
    await expect(
      evaluateGuard({
        deployRuns: [validDeploy],
        jobs: [
          { ...validJob, steps: [{ conclusion: "success", name: "Other" }] },
        ],
      })
    ).resolves.toBe("rejected");
    for (const recoveryRun of [
      {
        conclusion: "failure",
        created_at: "2026-12-23T18:01:00Z",
        path: ".github/workflows/web-recovery.yml",
        status: "completed",
        updated_at: "2026-12-23T18:02:00Z",
      },
      {
        conclusion: "cancelled",
        created_at: "2026-12-23T18:01:00Z",
        path: ".github/workflows/web-recovery.yml",
        status: "completed",
        updated_at: "2026-12-23T18:02:00Z",
      },
      {
        conclusion: null,
        created_at: "2026-12-23T17:59:00Z",
        path: ".github/workflows/web-recovery.yml",
        status: "in_progress",
        updated_at: "2026-12-23T17:59:30Z",
      },
    ]) {
      await expect(
        evaluateGuard({
          deployRuns: [validDeploy],
          recoveryRuns: [recoveryRun],
        })
      ).resolves.toBe("rejected");
    }
  });

  test("offers receipt retirement without assuming a verified outcome", () => {
    const inputs = ["on", "workflow_dispatch", "inputs"];
    expect(recovery.getIn(["jobs", "recover", "environment"])).toBe(
      "production"
    );
    const operations = recovery.getIn([...inputs, "operation", "options"]);
    expect(isSeq(operations) && operations.toJSON()).toContain(
      "retire-unknown"
    );
    expect(recovery.getIn([...inputs, "outcome", "default"])).toBe("unknown");
  });

  test.each([
    ["workflow_dispatch", "refs/heads/prod", true, true],
    ["workflow_dispatch", "refs/heads/main", false, false],
    ["workflow_dispatch", "refs/heads/feature", false, false],
    ["workflow_dispatch", "refs/tags/prod", false, false],
    ["release", "refs/tags/sdk-v1.0.0", false, false],
    ["workflow_run", "refs/heads/main", false, false],
    ["workflow_run", "refs/heads/prod", false, false],
    ["workflow_run", "refs/heads/feature", false, false],
  ])("authorizes event %s at %s", (eventName, ref, allowBackfill, allowSdk) => {
    for (const [document, job, expected] of [
      [backfill, "backfill", allowBackfill],
      [sdk, "authorize", allowSdk],
    ] as const) {
      const condition: unknown = document.getIn(["jobs", job, "if"]);
      if (typeof condition !== "string") {
        throw new TypeError("Missing source authorization condition.");
      }
      expect(
        runInNewContext(condition, {
          github: { event_name: eventName, ref },
          startsWith: (value: string, prefix: string) =>
            value.startsWith(prefix),
        })
      ).toBe(expected);
    }
  });

  test.each(["ahead", "identical", "behind", "diverged"])(
    "checks immutable revision ancestry: %s",
    async (status) => {
      const script: unknown = sdk.getIn([
        "jobs",
        "authorize",
        "steps",
        0,
        "with",
        "script",
      ]);
      if (typeof script !== "string") {
        throw new TypeError("Missing ancestry verification.");
      }
      const compareCommits = vi
        .fn<() => Promise<{ data: { status: string } }>>()
        .mockResolvedValue({ data: { status } });
      const outputs = new Map<string, string>();
      const setOutput = (key: string, value: string) => {
        outputs.set(key, value);
      };
      const execution: unknown = runInNewContext(
        `(async () => { ${script} })()`,
        {
          context: {
            eventName: "workflow_dispatch",
            payload: { inputs: { version: "1.0.0" } },
            repo: { owner: "owner", repo: "repo" },
            sha: "immutable-event-sha",
          },
          core: { info: vi.fn<(message: string) => void>(), setOutput },
          github: { rest: { repos: { compareCommits } } },
        }
      );
      const allowed = status === "ahead" || status === "identical";
      const result = await Promise.resolve(execution)
        .then(() => "authorized")
        .catch(() => "rejected");
      expect(result).toBe(allowed ? "authorized" : "rejected");
      expect(Object.fromEntries(outputs)).toStrictEqual(
        allowed ? { sha: "immutable-event-sha", tag: "" } : {}
      );
      expect(compareCommits).toHaveBeenCalledWith(
        expect.objectContaining({
          base: "immutable-event-sha",
          head: "prod",
        })
      );
    }
  );

  test.each([
    ["refs/heads/main", "success", "owner/repo", "sdk-v1.0.0", true],
    ["refs/heads/main", "failure", "owner/repo", "sdk-v1.0.0", false],
    ["refs/heads/main", "success", "fork/repo", "sdk-v1.0.0", false],
    ["refs/heads/main", "success", "owner/repo", "prod", false],
    ["refs/heads/prod", "success", "owner/repo", "sdk-v1.0.0", false],
  ])(
    "relays SDK requests from %s with %s on %s at %s only to prod",
    async (ref, conclusion, repository, branch, allowed) => {
      const condition: unknown = sdk.getIn(["jobs", "relay", "if"]);
      const script: unknown = sdk.getIn([
        "jobs",
        "relay",
        "steps",
        0,
        "with",
        "script",
      ]);
      if (typeof condition !== "string" || typeof script !== "string") {
        throw new TypeError("Missing SDK release relay.");
      }
      const payload = {
        workflow_run: {
          conclusion,
          event: "release",
          head_branch: branch,
          head_repository: { full_name: repository },
          id: 42,
          path: ".github/workflows/sdk-release-request.yml",
        },
      };
      const dispatch = vi
        .fn<(request: unknown) => Promise<void>>()
        .mockResolvedValue();
      const repo = { owner: "owner", repo: "repo" };
      const enabled: unknown = runInNewContext(condition, {
        github: { event: payload, event_name: "workflow_run", ref },
      });
      if (enabled === true) {
        const execution: unknown = runInNewContext(
          `(async () => { ${script} })()`,
          {
            context: { payload, repo },
            github: { rest: { actions: { createWorkflowDispatch: dispatch } } },
          }
        );
        await Promise.resolve(execution).catch((error: unknown) => {
          if (allowed || !String(error).includes("authorized")) {
            throw error;
          }
        });
      }
      const request = {
        ...repo,
        inputs: { request_run_id: "42", version: "1.0.0" },
        ref: "prod",
        workflow_id: "sdk-publish.yml",
      };
      expect(structuredClone(dispatch.mock.calls)).toStrictEqual(
        allowed ? [[request]] : []
      );
    }
  );

  test.each([
    [
      "release",
      "success",
      ".github/workflows/sdk-release-request.yml",
      "owner/repo",
      "sdk-v1.0.0",
      true,
    ],
    [
      "workflow_dispatch",
      "success",
      ".github/workflows/sdk-release-request.yml",
      "owner/repo",
      "sdk-v1.0.0",
      false,
    ],
    [
      "release",
      "failure",
      ".github/workflows/sdk-release-request.yml",
      "owner/repo",
      "sdk-v1.0.0",
      false,
    ],
    [
      "release",
      "success",
      ".github/workflows/other.yml",
      "owner/repo",
      "sdk-v1.0.0",
      false,
    ],
    [
      "release",
      "success",
      ".github/workflows/sdk-release-request.yml",
      "attacker/repo",
      "sdk-v1.0.0",
      false,
    ],
    [
      "release",
      "success",
      ".github/workflows/sdk-release-request.yml",
      "owner/repo",
      "main",
      false,
    ],
  ])(
    "verifies release request %s %s %s %s %s",
    async (event, conclusion, path, repository, branch, allowed) => {
      const script: unknown = sdk.getIn([
        "jobs",
        "authorize",
        "steps",
        0,
        "with",
        "script",
      ]);
      if (typeof script !== "string") {
        throw new TypeError("Missing release authorization.");
      }
      const compareCommits = vi
        .fn<() => Promise<{ data: { status: string } }>>()
        .mockResolvedValue({ data: { status: "ahead" } });
      const getWorkflowRun = vi.fn<() => Promise<unknown>>().mockResolvedValue({
        data: {
          conclusion,
          event,
          head_branch: branch,
          head_repository: { full_name: repository },
          head_sha: "release-sha",
          path,
        },
      });
      const outputs = new Map<string, string>();
      const setOutput = (key: string, value: string) => {
        outputs.set(key, value);
      };
      const execution: unknown = runInNewContext(
        `(async () => { ${script} })()`,
        {
          context: {
            eventName: "workflow_dispatch",
            payload: { inputs: { request_run_id: "42", version: "1.0.0" } },
            repo: { owner: "owner", repo: "repo" },
            sha: "release-sha",
          },
          core: { info: vi.fn<(message: string) => void>(), setOutput },
          github: {
            rest: { actions: { getWorkflowRun }, repos: { compareCommits } },
          },
        }
      );
      const result = await Promise.resolve(execution)
        .then(() => "authorized")
        .catch(() => "rejected");
      expect(result).toBe(allowed ? "authorized" : "rejected");
      expect(Object.fromEntries(outputs)).toStrictEqual(
        allowed ? { sha: "release-sha", tag: branch } : {}
      );
      expect(getWorkflowRun).toHaveBeenCalledWith(
        expect.objectContaining({ run_id: 42 })
      );
      expect(compareCommits).toHaveBeenCalledTimes(allowed ? 1 : 0);
    }
  );

  test("rejects an older prod ancestor before granting publishing outputs", async () => {
    const script: unknown = sdk.getIn([
      "jobs",
      "authorize",
      "steps",
      0,
      "with",
      "script",
    ]);
    if (typeof script !== "string") {
      throw new TypeError("Missing release authorization.");
    }
    const outputs = new Map<string, string>();
    const execution: unknown = runInNewContext(
      `(async () => { ${script} })()`,
      {
        context: {
          eventName: "workflow_dispatch",
          payload: { inputs: { request_run_id: "42", version: "1.0.0" } },
          repo: { owner: "owner", repo: "repo" },
          sha: "newer-prod-sha",
        },
        core: {
          info: vi.fn<(message: string) => void>(),
          setOutput: (key: string, value: string) => {
            outputs.set(key, value);
          },
        },
        github: {
          rest: {
            actions: {
              getWorkflowRun: vi
                .fn<() => Promise<unknown>>()
                .mockResolvedValue({
                  data: {
                    conclusion: "success",
                    event: "release",
                    head_branch: "sdk-v1.0.0",
                    head_repository: { full_name: "owner/repo" },
                    head_sha: "older-release-sha",
                    path: ".github/workflows/sdk-release-request.yml",
                  },
                }),
            },
            repos: {
              compareCommits: vi
                .fn<() => Promise<unknown>>()
                .mockResolvedValue({ data: { status: "ahead" } }),
            },
          },
        },
      }
    );
    await expect(Promise.resolve(execution)).rejects.toThrow(/provenance/u);
    expect(outputs.size).toBe(0);
  });
});
