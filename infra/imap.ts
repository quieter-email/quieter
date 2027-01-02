import { requireSecretResource } from "./secrets";
import { sentryEnvironment } from "./stage";
import type { SecretResources } from "./types";
import type { createWeb } from "./web";

export const createHostedImap = (input: {
  backendOrigin: ReturnType<typeof createWeb>["url"] | string;
  hostname: string | undefined;
  secretResources: SecretResources;
  selfHostZoneId?: string;
}) => {
  const { backendOrigin, hostname, secretResources } = input;
  if ($dev || !hostname) {
    return null;
  }
  if (
    !hostname.includes(".") ||
    new URL(`https://${hostname}`).hostname !== hostname
  ) {
    throw new Error("Hosted IMAP_HOST must be a DNS hostname without a port.");
  }
  const credentialSecret = requireSecretResource(
    secretResources,
    "IMAP_CREDENTIAL_SECRET"
  );
  const gatewayToken = requireSecretResource(
    secretResources,
    "IMAP_GATEWAY_TOKEN"
  );
  const tlsCertificate = new sst.Secret("ImapTlsCertificate");
  const tlsPrivateKey = new sst.Secret("ImapTlsPrivateKey");
  const validatedSecrets = $resolve([
    credentialSecret.value,
    gatewayToken.value,
    tlsCertificate.value,
    tlsPrivateKey.value,
  ]).apply(([credential, token, certificate, privateKey]) => {
    if (!token?.trim() || /\s/u.test(token)) {
      throw new Error(
        "Set a non-empty ImapGatewayToken secret without whitespace before enabling hosted IMAP."
      );
    }
    if (!credential?.trim()) {
      throw new Error(
        "Set the ImapCredentialSecret secret before enabling hosted IMAP."
      );
    }
    if (input.selfHostZoneId && credential.trim() === token.trim()) {
      throw new Error("Use different IMAP credential and gateway secrets.");
    }
    if (!certificate?.trim() || !privateKey?.trim()) {
      throw new Error(
        "Set ImapTlsCertificate and ImapTlsPrivateKey before enabling hosted IMAP."
      );
    }
    return true;
  });

  const vpc = new sst.aws.Vpc("ManagedImapVpc", { az: 2 });
  const cluster = new sst.aws.Cluster("ManagedImapCluster", { vpc });
  const listener = new aws.ec2.SecurityGroup("ManagedImapListener", {
    description: "Public implicit TLS for managed IMAP",
    egress: [
      {
        cidrBlocks: ["0.0.0.0/0"],
        fromPort: 1993,
        protocol: "tcp",
        toPort: 1993,
      },
    ],
    ingress: [
      {
        cidrBlocks: ["0.0.0.0/0"],
        fromPort: 993,
        protocol: "tcp",
        toPort: 993,
      },
    ],
    vpcId: vpc.id,
  });
  const target = new aws.ec2.SecurityGroup("ManagedImapTarget", {
    description: "Managed IMAP containers",
    egress: [
      {
        cidrBlocks: ["0.0.0.0/0"],
        fromPort: 443,
        protocol: "tcp",
        toPort: 443,
      },
    ],
    ingress: [
      {
        fromPort: 1993,
        protocol: "tcp",
        securityGroups: [listener.id],
        toPort: 1993,
      },
    ],
    vpcId: vpc.id,
  });
  const service = new sst.aws.Service("ManagedImap", {
    cluster,
    cpu: "0.5 vCPU",
    environment: {
      // Leave 256 MiB of the 1024 MiB Fargate task for runtime overhead and 10 MiB MIME/APPEND bursts.
      GOMEMLIMIT: "768MiB",
      IMAP_BACKEND_URL: $util
        .all([backendOrigin, validatedSecrets])
        .apply(([origin]) => new URL("/api/internal/imap", origin).href),
      IMAP_LISTEN_ADDR: "0.0.0.0:1993",
      ...(!input.selfHostZoneId && { SENTRY_ENVIRONMENT: sentryEnvironment }),
    },
    image: { context: "apps/imap-gateway" },
    link: [
      gatewayToken,
      tlsCertificate,
      tlsPrivateKey,
      ...(input.selfHostZoneId
        ? []
        : [requireSecretResource(secretResources, "SENTRY_DSN")]),
    ],
    loadBalancer: {
      rules: [{ forward: "1993/tcp", listen: "993/tcp" }],
    },
    memory: "1 GB",
    scaling: { max: 2, min: 2 },
    transform: {
      loadBalancer: (args) => {
        args.securityGroups = [listener.id];
      },
      loadBalancerSecurityGroup: (args) => {
        args.ingress = [];
      },
      service: (args) => {
        args.deploymentMaximumPercent = 200;
        args.deploymentMinimumHealthyPercent = 100;
        args.healthCheckGracePeriodSeconds = 15;
        args.networkConfiguration = {
          assignPublicIp: true,
          securityGroups: [target.id],
          subnets: vpc.publicSubnets,
        };
      },
      target: (args) => {
        args.deregistrationDelay = 30;
        args.preserveClientIp = "true";
        args.proxyProtocolV2 = false;
      },
    },
    wait: true,
  });
  sst.cloudflare.dns({ proxy: false, zone: input.selfHostZoneId }).createRecord(
    "ManagedImap",
    {
      name: hostname,
      type: "CNAME",
      value: service.nodes.loadBalancer.dnsName,
    },
    {}
  );
  return hostname;
};
