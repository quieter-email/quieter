"use client";

import type { RouterOutputs } from "@quieter/orpc";
import { Pill } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";

export const RecordState = ({
  message,
  ok,
}: {
  message: string;
  ok: boolean | null;
}) => {
  let tone: PillTone = "neutral";
  if (ok === true) {
    tone = "success";
  } else if (ok === false) {
    tone = "destructive";
  }

  return <Pill tone={tone}>{message}</Pill>;
};

export type DomainStatusTone = "success" | "warning" | "error" | "neutral";

export const getDomainVerificationStatus = ({
  domain,
  passingRecords,
  remainingRecords,
  sendingReady,
  totalRecords,
}: {
  domain: DomainDetail;
  passingRecords: number;
  remainingRecords: number;
  sendingReady: boolean;
  totalRecords: number;
}) => {
  if (domain.ownershipVerified) {
    let description = "The configured mail services are ready.";
    if (
      domain.inboundStatus === "failed" ||
      domain.outboundStatus === "failed"
    ) {
      description = "Review the DNS and routing checks below.";
    } else if (domain.inboundStatus === "pending_dns") {
      description = "Verify the incoming MX record to finish incoming setup.";
    } else if (!sendingReady) {
      description = "Sending setup is still in progress.";
    }
    return {
      description,
      label: "Ownership verified",
      tone: "success" as const satisfies DomainStatusTone,
    };
  }
  if (remainingRecords > 0 && passingRecords > 0) {
    return {
      description: `${passingRecords} of ${totalRecords} DNS records are ready. Fix the remaining ${remainingRecords}.`,
      label: "Partially verified",
      tone: "warning" as const satisfies DomainStatusTone,
    };
  }
  if (domain.inboundStatus === "failed" || domain.outboundStatus === "failed") {
    return {
      description:
        "Review the required records, including the ownership TXT record.",
      label: "DNS needs attention",
      tone: "error" as const satisfies DomainStatusTone,
    };
  }
  return {
    description: "Add the required DNS records, then run verification.",
    label: "Pending DNS",
    tone: "neutral" as const satisfies DomainStatusTone,
  };
};

export type DomainDetail = RouterOutputs["mailDomains"]["get"]["domain"];

export type DomainDnsCheck = NonNullable<
  DomainDetail["lastCheckResult"]
>["checks"][number];
