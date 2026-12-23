import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { describe, expect, test, vi } from "vite-plus/test";
import { parseDocument } from "yaml";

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

describe("privileged workflow trust", () => {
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
