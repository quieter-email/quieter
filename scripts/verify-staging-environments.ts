import { execFileSync } from "node:child_process";

import { z } from "zod";

const environmentList = z.object({
  environments: z.array(
    z.object({
      deployment_branch_policy: z
        .object({
          custom_branch_policies: z.boolean(),
          protected_branches: z.boolean(),
        })
        .nullish(),
      name: z.string(),
    })
  ),
});
const branchPolicies = z.object({
  branch_policies: z.array(z.object({ name: z.string(), type: z.string() })),
  total_count: z.number(),
});
const repository = "quieter-email/quieter";
const read = (path: string): unknown =>
  JSON.parse(
    execFileSync("gh", ["api", `repos/${repository}/${path}`], {
      encoding: "utf-8",
    })
  );

const errors: string[] = [];
const [batch] = process.argv.slice(2);
if (
  batch === undefined ||
  !/^staging\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(batch)
) {
  throw new Error("Supply a staging/<batch> branch name.");
}
const { environments } = environmentList.parse(
  read("environments?per_page=100")
);
for (const [name, branch] of [
  ["production", "main"],
  ["staging", batch],
] as const) {
  const environment = environments.find(
    (entry) => entry.name.toLowerCase() === name
  );
  const policy = environment?.deployment_branch_policy;
  if (
    environment === undefined ||
    policy?.custom_branch_policies !== true ||
    policy.protected_branches
  ) {
    errors.push(`Restrict the ${name} environment to the ${branch} branch.`);
    continue;
  }
  const { branch_policies: rules, total_count: total } = branchPolicies.parse(
    read(
      `environments/${encodeURIComponent(environment.name)}/deployment-branch-policies`
    )
  );
  if (total !== 1 || rules[0]?.type !== "branch" || rules[0]?.name !== branch) {
    errors.push(`Only the branch ${branch} may use ${name}.`);
  }
}
if (errors.length > 0) {
  throw new Error(errors.join("\n"));
}
