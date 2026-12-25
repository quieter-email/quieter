import { execFile } from "node:child_process";
import { promisify } from "node:util";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// oxlint-disable-next-line typescript/strict-void-return -- Node provides a custom promisify implementation for execFile.
const execute = promisify(execFile);
const read = async (path: string) => {
  const { stdout } = await execute("gh", [
    "api",
    `repos/quieter-email/quieter/${path}`,
  ]);
  const data: unknown = JSON.parse(stdout);
  if (!isRecord(data)) {
    throw new Error(`Invalid GitHub response for ${path}.`);
  }
  return data;
};

const { environments } = await read("environments?per_page=100");
if (!Array.isArray(environments)) {
  throw new TypeError("Missing GitHub environments.");
}
const restrictedNames = new Map<string, string | null>();
for (const entry of environments) {
  if (
    !isRecord(entry) ||
    typeof entry.name !== "string" ||
    restrictedNames.has(entry.name.toLowerCase())
  ) {
    throw new Error("Invalid or duplicate GitHub environment.");
  }
  const policy = entry.deployment_branch_policy;
  if (
    policy !== undefined &&
    policy !== null &&
    (!isRecord(policy) ||
      typeof policy.custom_branch_policies !== "boolean" ||
      typeof policy.protected_branches !== "boolean")
  ) {
    throw new Error(`Invalid branch policy for ${entry.name}.`);
  }
  restrictedNames.set(
    entry.name.toLowerCase(),
    policy?.custom_branch_policies === true &&
      policy.protected_branches === false
      ? entry.name
      : null
  );
}

const restrictions = [
  ["production", "prod"],
  ["npm-publish", "prod"],
  ["staging", "main"],
] as const;
const results = await Promise.all(
  restrictions.map(async ([name, branch]) => {
    const environment = restrictedNames.get(name);
    if (!environment) {
      return `Restrict the ${name} environment to the ${branch} branch.`;
    }
    const { branch_policies: rules, total_count: total } = await read(
      `environments/${encodeURIComponent(environment)}/deployment-branch-policies`
    );
    if (
      total !== 1 ||
      !Array.isArray(rules) ||
      rules.length !== 1 ||
      !isRecord(rules[0]) ||
      rules[0].type !== "branch" ||
      rules[0].name !== branch
    ) {
      return `Only the branch ${branch} may use ${name}.`;
    }
    return null;
  })
);
const errors = results.filter(Boolean);
if (errors.length > 0) {
  throw new Error(errors.join("\n"));
}
