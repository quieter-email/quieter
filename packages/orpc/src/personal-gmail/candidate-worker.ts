import { partitionAutoLabelCandidates } from "@quieter/mail/auto-label-matching";

import { matchesAgentEligibility } from "../mail-agent/policy";
import {
  candidateOrigin,
  decisionRequest,
  maxDecisionBytes,
} from "./candidate-contract";

declare const __QUIETER_CANDIDATE_BUILD_ID__: string;

export default {
  async fetch(request: Request) {
    if (
      request.url !== `${candidateOrigin}/${__QUIETER_CANDIDATE_BUILD_ID__}`
    ) {
      return new Response(null, { status: 404 });
    }
    const headers = {
      "cache-control": "no-store",
      "x-quieter-build": __QUIETER_CANDIDATE_BUILD_ID__,
    };
    if (request.method === "HEAD") {
      return new Response(null, { headers });
    }
    const length = Number(request.headers.get("content-length"));
    if (
      request.method !== "POST" ||
      request.headers.get("content-type") !== "application/json" ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > maxDecisionBytes
    ) {
      return new Response(null, { status: 400 });
    }
    const parsed = decisionRequest.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) {
      return new Response(null, { status: 400 });
    }
    const { data } = parsed;
    const { epoch, kind, message } = data;
    if (data.kind === "action") {
      const eligible =
        !data.eligibility || matchesAgentEligibility(data.eligibility, message);
      return Response.json({ eligible, epoch, kind }, { headers });
    }
    const result = partitionAutoLabelCandidates(
      data.labels.map((autoLabel, index) => ({ autoLabel, id: String(index) })),
      data.message
    );
    return Response.json(
      {
        ai: result.aiLabels.map(({ id }) => id),
        deterministic: result.deterministicLabelIds,
        epoch,
        kind,
      },
      { headers }
    );
  },
};
