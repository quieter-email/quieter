import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createSelfHostDeployment,
  parseSelfHostDatabaseUrl,
  selfHostCredentials,
  selfHostPolarEnvironment,
} from "@quieter/env/self-host";
import { selfHostSecretNames } from "@quieter/env/sst-secrets";
import { z } from "zod";

import { checkManagedMail } from "./self-host-mail.ts";

const config = createSelfHostDeployment();
const credentials = selfHostCredentials(config);
parseSelfHostDatabaseUrl(credentials.DATABASE_URL, config, "runtime");
const { accountId, domain, prefix, zoneId } = config;
const worker = `${prefix}-web`;
const database = `${prefix}-database`;
const account = `accounts/${accountId}`;
const target = createHash("sha256")
  .update(
    JSON.stringify([
      accountId,
      zoneId,
      domain,
      prefix,
      config.databaseHost,
      config.databaseName,
      config.runtimeUsername,
      config.migrationUsername,
      ...(config.business ? [selfHostPolarEnvironment(config.business)] : []),
      ...(config.database === "postgres" ? [config.database] : []),
    ])
  )
  .digest("hex");

const read = async (route: string) => {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/${route}`,
    {
      headers: { authorization: `Bearer ${credentials.CLOUDFLARE_API_TOKEN}` },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    }
  );
  const result = z
    .object({
      result: z.unknown(),
      result_info: z
        .object({
          is_truncated: z.boolean().optional(),
          total_pages: z.number().optional(),
        })
        .nullish(),
      success: z.literal(true),
    })
    .safeParse(await response.json());
  if (
    !response.ok ||
    !result.success ||
    result.data.result_info?.is_truncated === true ||
    (result.data.result_info?.total_pages ?? 1) > 1
  ) {
    throw new Error(
      `Incomplete Cloudflare response for ${route}. Check the token and account.`
    );
  }
  return result.data.result;
};

const checkWorker = async (
  name: string,
  hostname: string | undefined,
  driveId: string | undefined
) => {
  const [scripts, domains, records] = await Promise.all([
    read(`${account}/workers/scripts?script_name=${name}`),
    hostname ? read(`${account}/workers/domains?hostname=${hostname}`) : [],
    hostname ? read(`zones/${zoneId}/dns_records?name=${hostname}`) : [],
  ]);
  const script = z
    .array(z.object({ id: z.string() }))
    .parse(scripts)
    .find((item) => item.id === name);
  const binding = z
    .array(
      z.object({
        hostname: z.literal(hostname ?? ""),
        service: z.literal(name),
        zone_id: z.literal(zoneId),
      })
    )
    .max(1)
    .parse(domains)
    .at(0);
  const existingRecords = z.array(z.unknown()).parse(records);
  if (
    (!script && binding) ||
    (!binding && existingRecords.length > 0) ||
    (script && !driveId)
  ) {
    throw new Error(
      "Worker, Hyperdrive, state or DNS ownership conflict. Inspect the installation before continuing."
    );
  }
  if (script) {
    const settings = z
      .object({
        bindings: z.array(
          z.object({
            id: z.string().optional(),
            name: z.string(),
            text: z.string().optional(),
            type: z.string(),
          })
        ),
      })
      .safeParse(await read(`${account}/workers/scripts/${name}/settings`));
    if (
      !settings.success ||
      !settings.data.bindings.some(
        (item) =>
          item.name === "QUIETER_SELF_HOST_INSTALLATION" &&
          item.type === "plain_text" &&
          item.text === prefix
      ) ||
      !settings.data.bindings.some(
        (item) =>
          item.name === "AppDatabaseV2" &&
          item.type === "hyperdrive" &&
          item.id === driveId
      )
    ) {
      throw new Error(
        "The existing Worker and Hyperdrive must belong to this installation."
      );
    }
    return { binding, bindings: settings.data.bindings, exists: true };
  }
  return { binding, bindings: [], exists: false };
};

const checkTargets = async () => {
  const zone = z
    .object({
      account: z.object({ id: z.literal(accountId) }),
      name: z.hostname(),
      status: z.literal("active"),
    })
    .parse(await read(`zones/${zoneId}`));
  if (!domain.endsWith(`.${zone.name}`)) {
    throw new Error("Use a subdomain of the selected active zone.");
  }
  const certificate = z
    .object({ ca: z.literal(true), id: z.literal(config.caCertificateId) })
    .safeParse(
      await read(`${account}/mtls_certificates/${config.caCertificateId}`)
    );
  if (!certificate.success) {
    throw new Error(
      "Select the database CA certificate in this Cloudflare account."
    );
  }
  const [drives, buckets] = await Promise.all([
    read(`${account}/hyperdrive/configs`),
    read(`${account}/r2/buckets?name=sst-state`),
  ]);
  const drive = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(drives)
    .filter((item) => item.name === database);
  const state = z
    .object({ buckets: z.array(z.object({ name: z.string() })) })
    .parse(buckets)
    .buckets.some((item) => item.name === "sst-state");
  const driveId = state && drive.length === 1 ? drive[0]?.id : undefined;
  const {
    exists: script,
    binding,
    bindings,
  } = await checkWorker(worker, domain, driveId);
  if (!script && drive.length > 0) {
    throw new Error("Hyperdrive name already in use.");
  }
  const installed = bindings.find(
    (item) => item.name === "QUIETER_BUILD_ID" && item.type === "plain_text"
  )?.text;
  if (script && !/^[0-9a-f]{40}$/u.test(installed ?? "")) {
    throw new Error(
      "Cannot identify the installed web build. Inspect the Worker before upgrading."
    );
  }
  process.stdout.write(
    `Installed build: ${installed ?? "none"}. Candidate: ${config.buildId} (${config.profile}).\n`
  );
  if (config.previousBuild && config.previousBuild !== installed) {
    throw new Error(
      "The installed build differs from previous_build. Preview the current installation again."
    );
  }
  if (
    script &&
    installed !== config.buildId &&
    config.action === "deploy" &&
    !config.previousBuild
  ) {
    throw new Error(
      "Preview this upgrade, verify your recovery copy and enter the installed commit as previous_build."
    );
  }
  const hadBusiness = bindings.some(
    (item) => item.name === "QUIETER_SELF_HOST_BUSINESS" && item.text === "true"
  );
  if (script && hadBusiness !== Boolean(config.business)) {
    throw new Error(
      "Keep private and public installations separate. Use a new fork, database and hostnames."
    );
  }
  if (script && config.business) {
    for (const [name, value] of Object.entries(
      selfHostPolarEnvironment(config.business)
    )) {
      if (!bindings.some((item) => item.name === name && item.text === value)) {
        throw new Error(
          "Restore the original Polar server, organization and products."
        );
      }
    }
  }
  const hadGmail = bindings.some(
    (item) => item.name === "GOOGLE_GMAIL_CLIENT_ID"
  );
  const hadManaged = bindings.some(
    (item) => item.name === "QUIETER_SELF_HOST_MANAGED" && item.text === "true"
  );
  const hadImap = bindings.find((item) => item.name === "IMAP_HOST")?.text;
  if (
    (hadManaged && !config.managed) ||
    (hadImap && hadImap !== config.managed?.imapDomain)
  ) {
    throw new Error(
      "Restore the managed mail and IMAP configuration. Removing resources requires a reviewed decommission."
    );
  }
  const hadLive =
    hadGmail &&
    bindings.some((item) => item.name === "GMAIL_LIVE_SYNC_TOKEN_SECRET");
  if ((hadGmail && !config.gmail) || (hadLive && !config.gmailLive)) {
    throw new Error(
      "Removing Gmail or live resources requires a reviewed decommission. Restore the installed profile."
    );
  }
  if (config.gmailLive) {
    const live = config.gmailLive;
    if (!live.domain.endsWith(`.${zone.name}`)) {
      throw new Error("Use a live subdomain of the same active zone.");
    }
    const ingress = await checkWorker(live.workerName, live.domain, driveId);
    const queues = z
      .array(z.object({ queue_name: z.string() }))
      .parse(
        await read(
          `${account}/queues?name=${live.queueName}&name=${live.deadLetterQueueName}`
        )
      );
    if (
      ingress.exists !== hadLive ||
      (ingress.exists
        ? ![live.queueName, live.deadLetterQueueName].every((queue) =>
            queues.some((item) => item.queue_name === queue)
          )
        : queues.length !== 0)
    ) {
      throw new Error(
        "Gmail live Worker or queue ownership conflict. Inspect the installation before continuing."
      );
    }
  }
  if (config.managed) {
    const { apiDomain, liveDomain, dispatchDomain, imapDomain, bucket } =
      config.managed;
    const hosts = [
      apiDomain,
      liveDomain,
      dispatchDomain,
      ...(imapDomain ? [imapDomain] : []),
    ];
    if (hosts.some((host) => !host.endsWith(`.${zone.name}`))) {
      throw new Error(
        "All managed service hostnames must belong to the selected active zone."
      );
    }
    const workers = await Promise.all([
      checkWorker(`${prefix}-api`, apiDomain, driveId),
      checkWorker(`${prefix}-dispatch`, dispatchDomain, driveId),
      checkWorker(`quieter-self-host-${prefix}-muscript`, liveDomain, driveId),
      checkWorker(`quieter-self-host-${prefix}-mmscript`, undefined, driveId),
    ]);
    if (workers.some((item) => item.exists !== hadManaged)) {
      throw new Error(
        "Managed Worker ownership mismatch. Check the deployment state."
      );
    }
    for (const name of [`${prefix}-repair`, `${prefix}-repair-dead`]) {
      const queues = z
        .array(z.object({ queue_name: z.string() }))
        .parse(await read(`${account}/queues?name=${name}`));
      if (queues.some((q) => q.queue_name === name) !== hadManaged) {
        throw new Error("Managed queue ownership mismatch.");
      }
    }
    if (imapDomain) {
      const records = z
        .array(
          z.object({
            content: z.string(),
            proxied: z.boolean().optional(),
            type: z.string(),
          })
        )
        .parse(await read(`zones/${zoneId}/dns_records?name=${imapDomain}`));
      if (
        hadImap
          ? records.length !== 1 ||
            records[0]?.type !== "CNAME" ||
            records[0].proxied !== false ||
            !records[0].content.endsWith(
              `.${config.managed.region}.elb.amazonaws.com`
            )
          : records.length > 0
      ) {
        throw new Error(
          "IMAP requires a dedicated, unproxied hostname. Check the existing DNS record."
        );
      }
    }
    const storage = `${account}/r2/buckets/${bucket}/domains`;
    const publicUrl = z
      .object({ enabled: z.boolean() })
      .parse(await read(`${storage}/managed`));
    const custom = z
      .object({ domains: z.array(z.unknown()) })
      .parse(await read(`${storage}/custom`));
    if (publicUrl.enabled || custom.domains.length > 0) {
      throw new Error(
        `Keep raw mail private. Disable the r2.dev URL and remove custom domains on ${bucket}.`
      );
    }
  }
  if (state) {
    const hasObject = async (key: string) =>
      z
        .array(z.object({ key: z.string() }))
        .parse(
          await read(
            `${account}/r2/buckets/sst-state/objects?prefix=${encodeURIComponent(key)}`
          )
        )
        .some((object) => object.key === key);
    const stage = `quieter-self-host/${prefix}`;
    if (
      !(await hasObject(`passphrase/${stage}`)) ||
      (script && !(await hasObject(`app/${stage}`)))
    ) {
      throw new Error(
        "The existing sst-state bucket does not contain this installation. Use a dedicated account or restore its state."
      );
    }
  }
  process.stdout.write(
    `${[
      `Cloudflare account ${accountId}, zone ${zone.name} (${zoneId})`,
      `${script ? "Update" : "Create"} Worker ${worker} and Hyperdrive ${database}. Use private R2 bucket sst-state for ${prefix}.`,
      `${binding ? "Keep" : "Add"} Worker custom domain ${domain}. Review custom domain DNS changes before deploying.`,
      `${config.database} (${config.searchEngine} search) ${config.databaseHost}/${config.databaseName}. Roles ${config.runtimeRole} (runtime) and ${config.migrationRole} (migrations).`,
      `Google sign-in redirect ${config.origin}/api/auth/callback/google`,
      ...(config.gmail
        ? [`Gmail authorization redirect ${config.origin}/api/gmail/callback`]
        : []),
      ...(config.authMailDomain
        ? [`Auth mail relay https://${config.authMailDomain}/api/send`]
        : []),
      ...(config.gmailLive
        ? [
            `Live Worker ${config.gmailLive.workerName}, custom domain ${config.gmailLive.domain}, Durable Objects, cron and queues ${config.gmailLive.queueName}, ${config.gmailLive.deadLetterQueueName}.`,
            `Google Pub/Sub topic ${config.gmailLive.topic} and subscription ${config.gmailLive.subscription}. Set push endpoint and audience https://${config.gmailLive.domain}/gmail/pubsub.`,
          ]
        : []),
      "Cloudflare, Google and database usage can incur recurring charges.",
    ].join("\n")}\n`
  );
  if (config.business) {
    const { checkSelfHostPolar } =
      await import("../packages/billing/scripts/self-host-polar.ts");
    await checkSelfHostPolar(config, credentials);
    process.stdout.write(
      `Public signup enabled. Polar ${config.business.sandbox ? "sandbox" : "production"}. Webhook ${config.origin}/api/auth/polar/webhooks\n`
    );
  }
  if (config.managed) {
    process.stdout.write(
      `Monthly estimated SES limit ${config.monthlyMailCents} USD cents.\n`
    );
  }
  return { existing: state, hadGmail, hadImap, hadLive, hadManaged };
};

const sst = (args: string[]) => {
  const result = spawnSync(
    process.execPath,
    [
      "node_modules/sst/bin/sst.mjs",
      "secret",
      ...args,
      "--config",
      "sst.self-host.config.ts",
      "--stage",
      prefix,
    ],
    {
      encoding: "utf-8",
      env: { ...process.env, NO_COLOR: "1" },
      timeout: 90_000,
    }
  );
  if (result.status !== 0) {
    throw new Error(
      "Could not access operator SST Secrets. Output suppressed to protect credentials."
    );
  }
  return result.stdout;
};
const prepareRelease = ({
  existing,
  hadGmail,
  hadLive,
  hadManaged,
  hadImap,
}: Awaited<ReturnType<typeof checkTargets>>) => {
  const current = new Map<string, string>();
  if (existing) {
    const lines = sst(["list"]).trim().split(/\r?\n/u);
    if (lines.shift() !== `# quieter-self-host/${prefix}`) {
      throw new Error("Unexpected SST secret store or fallback values.");
    }
    for (const line of lines) {
      const separator = line.indexOf("=");
      current.set(line.slice(0, separator), line.slice(separator + 1));
    }
    if (
      current.get("SelfHostTarget") !== target ||
      !/^[\w-]{43}$/u.test(current.get("BetterAuthSecret") ?? "")
    ) {
      throw new Error(
        "Installation target or authentication key changed. Restore the original installation state."
      );
    }
  }
  const desired = new Map([["SelfHostTarget", target]]);
  const { managed } = config;
  const managedTarget =
    managed &&
    createHash("sha256")
      .update(JSON.stringify({ ...managed, imapDomain: undefined }))
      .digest("hex");
  const previousManaged =
    hadManaged ||
    current.has("SelfHostManagedTarget") ||
    current.has("MailIngestToken");
  const previousImap =
    Boolean(hadImap) ||
    current.has("SelfHostImapDomain") ||
    current.has("ImapCredentialSecret");
  if (
    (previousManaged &&
      (!managedTarget ||
        current.get("SelfHostManagedTarget") !== managedTarget)) ||
    (previousImap &&
      (!managed?.imapDomain ||
        current.get("SelfHostImapDomain") !== managed.imapDomain))
  ) {
    throw new Error(
      "Restore the original managed mail targets and IMAP hostname."
    );
  }
  if (managedTarget) {
    desired.set("SelfHostManagedTarget", managedTarget);
  }
  if (
    managed?.imapDomain &&
    credentials.SELF_HOST_IMAP_CERT_BASE64 &&
    credentials.SELF_HOST_IMAP_KEY_BASE64
  ) {
    desired.set("SelfHostImapDomain", managed.imapDomain);
    desired.set("ImapTlsCertificate", credentials.SELF_HOST_IMAP_CERT_BASE64);
    desired.set("ImapTlsPrivateKey", credentials.SELF_HOST_IMAP_KEY_BASE64);
  }
  const previousGmail =
    hadGmail ||
    current.has("SelfHostGmail") ||
    current.has("GoogleGmailClientId");
  const liveTarget =
    config.gmailLive &&
    createHash("sha256").update(JSON.stringify(config.gmailLive)).digest("hex");
  if (
    (previousGmail && !config.gmail) ||
    (current.has("SelfHostLiveTarget") &&
      current.get("SelfHostLiveTarget") !== liveTarget)
  ) {
    throw new Error(
      "Restore the previous Gmail configuration before deploying."
    );
  }
  if (config.gmail) {
    desired.set("SelfHostGmail", "enabled");
  }
  if (liveTarget) {
    desired.set("SelfHostLiveTarget", liveTarget);
  }
  const generated = new Map<keyof typeof selfHostSecretNames, boolean>([
    ["GMAIL_TOKEN_ENCRYPTION_KEY", previousGmail],
    ["GMAIL_TOKEN_ENCRYPTION_KEY_CURRENT", previousGmail],
    [
      "GMAIL_LIVE_SYNC_TOKEN_SECRET",
      hadLive || current.has("SelfHostLiveTarget") || previousManaged,
    ],
    ["MAIL_INGEST_TOKEN", previousManaged],
    ["IMAP_CREDENTIAL_SECRET", previousImap],
    ["IMAP_GATEWAY_TOKEN", previousImap],
  ]);
  const supplied: Record<string, string | undefined> = credentials;
  for (const key of config.secretNames) {
    const name = selfHostSecretNames[key];
    const stored = current.get(name);
    if (key === "BETTER_AUTH_SECRET") {
      desired.set(name, stored ?? randomBytes(32).toString("base64url"));
    } else if (generated.has(key)) {
      const required = generated.get(key);
      if (
        (required === true || stored !== undefined) &&
        !/^[a-f0-9]{64}$/u.test(stored ?? "")
      ) {
        throw new Error(
          `Restore the original ${name} secret. It cannot be regenerated for this installation.`
        );
      }
      desired.set(name, stored ?? randomBytes(32).toString("hex"));
    } else {
      const value = supplied[key];
      if (!value) {
        throw new Error(`Missing ${name}.`);
      }
      desired.set(name, value);
    }
  }
  if (managed) {
    const secrets = [...generated.keys()]
      .map((key) => desired.get(selfHostSecretNames[key]))
      .filter(Boolean);
    if (new Set(secrets).size !== secrets.length) {
      throw new Error("Use independent signing, ingest and IMAP secrets.");
    }
  }
  const changes = [...desired].filter(
    ([name, value]) => current.get(name) !== value
  );
  if (changes.some(([, value]) => /['\\\r\n]/u.test(value))) {
    throw new Error(
      "SST secret values must fit on one line without apostrophes or backslashes. URL-encode database passwords."
    );
  }
  if (managed) {
    checkManagedMail(config, managed, credentials, hadManaged);
  }
  process.stdout.write(
    `SST secrets to initialize or update: ${changes.length}.\n`
  );
  if (config.action !== "deploy" || changes.length === 0) {
    return;
  }
  const directory = mkdtempSync(path.join(tmpdir(), "quieter-release-"));
  try {
    const file = path.join(directory, "secrets.env");
    writeFileSync(
      file,
      changes.map(([key, value]) => `${key}='${value}'`).join("\n"),
      { mode: 0o600 }
    );
    sst(["load", file]);
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

prepareRelease(await checkTargets());
