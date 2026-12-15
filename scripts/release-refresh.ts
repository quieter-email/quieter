import { execFileSync } from "node:child_process";

import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true }).transform(Date.parse);
const workflowRun = z.object({
  id: z.number(),
  run_attempt: z.number(),
  status: z.string(),
  updated_at: timestamp,
});
const runs = z.object({
  total_count: z.number(),
  workflow_runs: z.array(workflowRun),
});
const jobs = z.object({
  jobs: z.array(
    z.object({
      conclusion: z.string().nullable(),
      name: z.string(),
      run_attempt: z.number(),
      runner_id: z.number().nullish(),
      steps: z
        .array(
          z.object({
            completed_at: timestamp.nullable(),
            conclusion: z.string().nullable(),
            name: z.string(),
            started_at: timestamp.nullable(),
          })
        )
        .optional(),
    })
  ),
  total_count: z.number(),
});

const refreshState = "Refresh SST state";
const bootstrap = "Bootstrap private native web Worker";
const deploy = "Deploy prepared build with SST";
const secure = "Disable direct private release URLs";
const verify = "Verify public site Worker";
const restore = [
  "Restore the retained native web version",
  "Restore and verify previous web version",
];

const readWorkflowRuns = (read: (path: string) => unknown, query: string) => {
  // A push between pages can shift the boundary. Retry from the first page
  // instead of accepting a listing with missing or duplicated runs.
  for (let retry = 0; retry < 2; retry += 1) {
    const history = new Map<number, z.infer<typeof workflowRun>>();
    let expected: number | undefined;
    for (let page = 1; ; page += 1) {
      const { total_count: total, workflow_runs: batch } = runs.parse(
        read(`${query}&page=${page}`)
      );
      if (total >= 1000) {
        return null;
      }
      expected ??= total;
      if (
        total !== expected ||
        batch.length !== Math.min(100, total - history.size)
      ) {
        break;
      }
      const { size } = history;
      for (const run of batch) {
        history.set(run.id, run);
      }
      if (history.size !== size + batch.length) {
        break;
      }
      if (history.size === total) {
        return history;
      }
    }
  }
  return null;
};

export const needsReleaseRefresh = (
  read: (path: string) => unknown,
  runId: number,
  attempt: number
) => {
  // GitHub lists runs by creation time, even when an older run is retried.
  // Include its 30-day retry window and a day for queued or in-flight releases.
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - 31);
  const history = new Map<number, z.infer<typeof workflowRun>>();
  for (const workflow of ["sst-deploy", "web-recovery"]) {
    const query = `workflows/${workflow}.yml/runs?branch=main&created=%3E%3D${since.toISOString().slice(0, 10)}&exclude_pull_requests=true&per_page=100`;
    const listed = readWorkflowRuns(read, query);
    if (!listed) {
      return true;
    }
    for (const [id, run] of listed) {
      if (history.has(id)) {
        return true;
      }
      history.set(id, run);
    }
  }
  if (history.get(runId)?.run_attempt !== attempt) {
    return true;
  }
  if (attempt === 1) {
    history.delete(runId);
  }
  const recent = [...history.values()].toSorted(
    (a, b) => b.updated_at - a.updated_at
  );
  let reconciledAt = 0;
  let changedAt = 0;
  let inspected = 0;
  for (const run of recent) {
    if (run.updated_at < reconciledAt && run.status === "completed") {
      continue;
    }
    if (inspected >= 100) {
      return true;
    }
    inspected += 1;
    const result = jobs.parse(
      read(`runs/${run.id}/jobs?filter=all&per_page=100`)
    );
    if (result.jobs.length !== result.total_count) {
      return true;
    }
    for (const job of result.jobs) {
      if (
        (run.id === runId && job.run_attempt === attempt) ||
        (job.conclusion === null && (job.steps?.length ?? 0) === 0) ||
        (job.conclusion === "cancelled" &&
          (job.runner_id === null || job.runner_id === 0) &&
          job.steps?.length === 0) ||
        job.conclusion === "skipped"
      ) {
        continue;
      }
      const steps = new Map(job.steps?.map((step) => [step.name, step]));
      const recovery =
        job.name === "recover" || restore.some((name) => steps.has(name));
      if (!recovery && job.name !== "Deploy production" && !steps.has(deploy)) {
        continue;
      }
      const names = recovery ? restore : [refreshState, bootstrap, deploy];
      for (const name of names) {
        const step = steps.get(name);
        if (
          step?.conclusion === "skipped" ||
          (name === refreshState && step?.conclusion === "success") ||
          (job.conclusion === null && step?.started_at === null)
        ) {
          continue;
        }
        if (!step || step.started_at === null) {
          return true;
        }
        changedAt = Math.max(changedAt, step.started_at);
      }
      // Public site verification can roll back a successful apply.
      if (
        [deploy, secure, verify].every(
          (name) => steps.get(name)?.conclusion === "success"
        )
      ) {
        reconciledAt = Math.max(
          reconciledAt,
          steps.get(verify)?.completed_at ?? 0
        );
      }
    }
  }
  return changedAt >= reconciledAt;
};

if (import.meta.main) {
  const [repo, id, attempt] = process.argv.slice(2);
  let refresh = true;
  try {
    refresh = needsReleaseRefresh(
      (path) => {
        const response = execFileSync(
          "gh",
          ["api", `repos/${repo}/actions/${path}`],
          {
            encoding: "utf-8",
            maxBuffer: 4 * 1024 * 1024,
          }
        );
        return JSON.parse(response);
      },
      Number(id),
      Number(attempt)
    );
  } catch (error) {
    const issue = error instanceof z.ZodError ? error.issues[0] : undefined;
    let reason = "GitHub API request failed";
    if (issue) {
      reason = `${issue.code} at ${issue.path.join(".")}`;
    } else if (error instanceof SyntaxError) {
      reason = "invalid JSON from GitHub";
    }
    process.stderr.write(
      `Unable to confirm production history (${reason}). Refreshing SST state.\n`
    );
  }
  process.stdout.write(`refresh=${refresh}\n`);
}
