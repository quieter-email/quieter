import { describe, expect, test } from "vite-plus/test";

import { needsReleaseRefresh } from "./release-refresh.ts";

const step = (name: string, conclusion: string, time: number) => {
  const started = new Date(time);
  return {
    completed_at: new Date(time + 1).toISOString(),
    conclusion,
    name,
    started_at: started.toISOString(),
  };
};

const release = (time: number, outcome: "failure" | "skipped" | "success") => {
  const applied = outcome === "success";

  return {
    conclusion: "failure",
    name: "Deploy production",
    run_attempt: 1,
    steps: [
      step("Bootstrap private native web Worker", "skipped", time),
      step("Deploy prepared build with SST", outcome, time),
      step(
        "Disable direct private release URLs",
        applied ? "success" : "skipped",
        time + 2
      ),
      step(
        "Verify public site Worker",
        applied ? "success" : "skipped",
        time + 4
      ),
      step(
        "Verify the public catalog",
        applied ? "failure" : "skipped",
        time + 6
      ),
    ],
  };
};

const check = (history: ReturnType<typeof release>[][]) => {
  const runs = history.map((jobs, id) => ({
    id,
    run_attempt: jobs.length + Number(id === 0),
    status: id === 0 ? "in_progress" : "completed",
    updated_at: new Date(500 - id).toISOString(),
  }));
  return needsReleaseRefresh(
    (path) => {
      if (path.startsWith("workflows/")) {
        const recovery = path.includes("web-recovery.yml");
        const selected = runs.filter(
          ({ id }) => (history[id]?.[0]?.name === "recover") === recovery
        );
        return { total_count: selected.length, workflow_runs: selected };
      }
      const jobs = history[Number(path.split("/")[1])] ?? [];
      return { jobs, total_count: jobs.length };
    },
    0,
    runs[0]?.run_attempt ?? 1
  );
};

describe("SST state reconciliation", () => {
  test("a missing baseline requires a refresh", () => {
    expect(check([[], [release(200, "skipped")]])).toBeTruthy();
  });

  test("a later smoke failure and an aborted build leave a verified apply clean", () => {
    expect(
      check([[], [release(200, "skipped")], [release(100, "success")]])
    ).toBeFalsy();
  });

  test("a failed retry before apply cannot hide an interrupted apply", () => {
    const retry = { ...release(300, "skipped"), run_attempt: 2 };
    expect(
      check([[release(200, "failure"), retry], [release(100, "success")]])
    ).toBeTruthy();
  });

  test("failed site verification can roll back a successful apply", () => {
    const failed = release(200, "success");
    failed.steps = failed.steps.map((item) =>
      item.name === "Verify public site Worker"
        ? { ...item, conclusion: "failure" }
        : item
    );
    expect(check([[], [failed], [release(100, "success")]])).toBeTruthy();
  });

  test("a partial restore requires a later apply, even if workflows finish out of order", () => {
    const recovery = {
      ...release(200, "failure"),
      name: "recover",
      steps: [
        step("Restore the retained native web version", "failure", 200),
        step("Restore and verify previous web version", "skipped", 201),
      ],
    };
    expect(check([[], [release(100, "success")], [recovery]])).toBeTruthy();
    expect(check([[], [recovery], [release(300, "success")]])).toBeFalsy();
  });
});
