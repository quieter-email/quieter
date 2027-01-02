import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const usage = `Prepare a local application rollback patch

  vp run self-host:rollback --from <current build SHA> --to <healthy ancestor SHA>

Run from a clean checkout of the current build. Use full commit IDs.
This command never applies the patch, pushes a branch or deploys.
`;

const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "inherit"],
  });

// Every other path may change how this installation is built, bound or stored.
const appSource =
  /^(?:apps\/web|packages\/(?:ai|app|auth|billing|calendar|gmail|orpc|ui))\/src\/.+\.(?:css|svg|tsx?|wgsl)$/u;
const configuration = /(?:^|[/.\-_])(?:bindings?|config|env|secrets?)[/.\-_]/iu;
const nonRuntime = /^(?:docs\/|(?:apps|packages)\/[^/]+\/tests\/|[^/]+\.md$)/u;

const prepare = (from: string, to: string) => {
  if (
    !/^[a-f0-9]{40}$/u.test(from) ||
    !/^[a-f0-9]{40}$/u.test(to) ||
    from === to
  ) {
    throw new Error("Provide two different full Git commit IDs.");
  }
  if (
    git("rev-parse", "--show-prefix").trim() !== "" ||
    git("rev-parse", "HEAD").trim() !== from ||
    git("status", "--porcelain", "--untracked-files=normal") !== ""
  ) {
    throw new Error("Start from a clean repository root at the --from commit.");
  }
  if (git("merge-base", to, from).trim() !== to) {
    throw new Error(
      "The healthy build must be an ancestor of the current one."
    );
  }

  const diff = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
  // With renames disabled each raw record is a mode/status header and one path.
  const records = git(...diff, "--raw", "-z", from, to, "--").split("\0");
  const changes: string[] = [];
  const blocked: string[] = [];
  for (let i = 0; i < records.length - 1; i += 2) {
    const header = records[i] ?? "";
    const name = records[i + 1] ?? "";
    if (nonRuntime.test(name)) {
      continue;
    }
    if (
      !/^:(?:100644|000000) (?:100644|000000) /u.test(header) ||
      !appSource.test(name) ||
      configuration.test(name)
    ) {
      blocked.push(name);
    } else {
      changes.push(name);
    }
  }
  if (blocked.length > 0) {
    throw new Error(
      `Changes outside the supported application sources require a forward fix. Review these paths:\n${blocked.join("\n")}`
    );
  }
  if (changes.length === 0) {
    throw new Error("These builds have no application changes to roll back.");
  }

  const patch = execFileSync(
    "git",
    [
      "--literal-pathspecs",
      ...diff,
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--binary",
      from,
      to,
      "--",
      ...changes,
    ],
    { maxBuffer: 64 * 1024 * 1024 }
  );
  execFileSync("git", ["apply", "--check", "--index", "-"], { input: patch });
  mkdirSync(".scratch", { recursive: true });
  const file = `${mkdtempSync(".scratch/rollback-")}/application.patch`;
  writeFileSync(file, patch, { flag: "wx", mode: 0o600 });
  process.stdout.write(
    `Prepared ${changes.length} application changes from ${from} to ${to}.\n` +
      `Review ${file} before applying it on a new branch.\n` +
      "Follow docs/self-hosting-rollback.md to verify and release the fix.\n"
  );
};

try {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      help: { short: "h", type: "boolean" },
      to: { type: "string" },
    },
  });
  if (values.help === true || process.argv.length === 2) {
    process.stdout.write(usage);
  } else {
    prepare(values.from ?? "", values.to ?? "");
  }
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : "Rollback preparation failed."}\n`
  );
  process.exitCode = 1;
}
