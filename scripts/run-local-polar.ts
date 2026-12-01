import { spawnSync } from "node:child_process";

const webhook = "http://localhost:3000/api/auth/polar/webhooks";
const result =
  process.platform === "win32"
    ? spawnSync("wsl", ["-e", "bash", "scripts/local-polar.sh"], {
        stdio: "inherit",
      })
    : spawnSync("polar", ["listen", webhook], { stdio: "inherit" });

if (result.error) {
  process.stderr.write(
    "Install the official Polar CLI before running dev:polar. See docs/development.md.\n"
  );
}

process.exitCode = result.status ?? 1;
