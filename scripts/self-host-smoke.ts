import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import {
  createSelfHostDeployment,
  operatorDomain,
} from "@quieter/env/self-host";
import { z } from "zod";

const usage = `vp run self-host:smoke --profile <web|gmail|gmail-live|managed|business>
  --domain mail.example.org --build <40-character commit SHA>
  gmail-live adds --live-domain push.example.org
  managed adds --live-domain live.example.org --api-domain api.example.org
  business uses the managed flags plus --gmail-domain push.example.org
Use separate hostnames without schemes, paths or ports.`;

const readTargets = () => {
  const { values } = parseArgs({
    options: {
      "api-domain": { type: "string" },
      build: { type: "string" },
      domain: { type: "string" },
      "gmail-domain": { type: "string" },
      help: { type: "boolean" },
      "live-domain": { type: "string" },
      profile: { type: "string" },
      release: { type: "boolean" },
    },
  });
  if (values.help === true && Object.keys(values).length === 1) {
    return null;
  }
  if (values.release === true) {
    const config = createSelfHostDeployment();
    if (Object.keys(values).length !== 1 || config.action !== "deploy") {
      throw new Error(
        "Release checks require the deploy job without overrides."
      );
    }
    return {
      api: config.managed?.apiDomain,
      build: config.buildId,
      domain: config.domain,
      gmail: config.gmailLive?.domain,
      live: config.managed?.liveDomain,
      release: true,
    };
  }
  const profile = z
    .enum(["web", "gmail", "gmail-live", "managed", "business"])
    .parse(values.profile);
  const managed = profile === "managed" || profile === "business";
  const domain = operatorDomain.parse(values.domain);
  const api = (managed ? operatorDomain : z.undefined()).parse(
    values["api-domain"]
  );
  const live = (
    managed || profile === "gmail-live" ? operatorDomain : z.undefined()
  ).parse(values["live-domain"]);
  const gmail = (profile === "business" ? operatorDomain : z.undefined()).parse(
    values["gmail-domain"]
  );
  const hosts = [domain, api, live, gmail].filter(Boolean);
  if (new Set(hosts).size !== hosts.length) {
    throw new Error("Use separate hostnames for each service.");
  }
  return {
    api,
    build: z
      .string()
      .regex(/^[0-9a-f]{40}$/u)
      .parse(values.build),
    domain,
    gmail: managed ? gmail : live,
    live: managed ? live : undefined,
    release: false,
  };
};

type Check = {
  name: string;
  status: number;
  url: string;
  verify?: (response: Response) => Promise<boolean> | boolean;
};

const checksFor = ({
  api,
  build,
  domain,
  gmail,
  live,
}: NonNullable<ReturnType<typeof readTargets>>) => {
  const checks: Check[] = [
    {
      name: "Web build and database",
      status: 200,
      url: `https://${domain}/api/health`,
      verify: async (response) =>
        z
          .object({ buildId: z.literal(build), healthy: z.literal(true) })
          .safeParse(await response.json()).success,
    },
    {
      name: "Sign-in page",
      status: 200,
      url: `https://${domain}/auth`,
      // TanStack renders route data on the server and the sign-in button in the browser.
      verify: async (response) =>
        response.headers.get("content-type")?.startsWith("text/html") ===
          true &&
        /#_app#auth#auth"[^}]*s:"success"/u.test(await response.text()),
    },
  ];
  if (api) {
    checks.push({
      name: "Mail API",
      status: 200,
      url: `https://${api}/openapi.json`,
      verify: async (response) =>
        z
          .object({
            openapi: z.literal("3.1.0"),
            paths: z.object({ "/api/send": z.object({ post: z.object({}) }) }),
          })
          .safeParse(await response.json()).success,
    });
  }
  if (live) {
    checks.push({
      name: "Managed live updates",
      status: 426,
      url: `https://${live}/mail/live`,
    });
  }
  if (gmail) {
    checks.push({
      name: "Gmail live updates",
      status: 426,
      url: `https://${gmail}/mail/live`,
    });
  }
  if (api && gmail) {
    checks.push({
      name: "Billing webhook",
      status: 405,
      url: `https://${domain}/api/auth/polar/webhooks`,
      verify: (response) => response.headers.get("allow") === "POST",
    });
  }
  return checks;
};

const probe = async (check: Check) => {
  try {
    const response = await fetch(check.url, {
      cache: "no-store",
      credentials: "omit",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status !== check.status) {
      await response.body?.cancel();
      return `HTTP ${response.status}, expected ${check.status}`;
    }
    if (check.verify && !(await check.verify(response))) {
      return "unexpected response or build";
    }
    return null;
  } catch {
    return "request failed or unreadable response";
  }
};

const main = async () => {
  const targets = readTargets();
  if (!targets) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const checks = checksFor(targets);
  await Promise.all(
    checks.map(async (check) => {
      const attempts = targets.release ? 13 : 1;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        const problem = await probe(check);
        if (!problem) {
          process.stdout.write(`PASS ${check.name}\n`);
          return;
        }
        if (attempt === attempts) {
          process.stderr.write(`FAIL ${check.name} (${problem})\n`);
          process.exitCode = 1;
          return;
        }
        await delay(10_000);
      }
    })
  );
};

try {
  await main();
} catch {
  process.stderr.write(`Invalid self-host smoke settings.\n${usage}\n`);
  process.exitCode = 1;
}
