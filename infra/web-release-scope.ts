import type { webReleasePlanSchema } from "@quieter/env/deployment";
import type { z } from "zod";

export const getWebReleaseServiceName = (
  stage: "production" | "staging",
  slot: "a" | "b" | "c"
) => `quieter-${stage}-web-release-${slot}`;

export const WEB_RELEASE_SLOTS = [
  {
    componentName: "WebReleaseA",
    serviceName: getWebReleaseServiceName("production", "a"),
    slot: "a",
  },
  {
    componentName: "WebReleaseB",
    serviceName: getWebReleaseServiceName("production", "b"),
    slot: "b",
  },
] as const;

// Upload staging builds away from both releases the router still serves.
export const STAGING_WEB_RELEASE_SLOTS = [
  ...WEB_RELEASE_SLOTS.map(({ componentName, slot }) => ({
    componentName,
    serviceName: getWebReleaseServiceName("staging", slot),
    slot,
  })),
  {
    componentName: "WebReleaseC",
    serviceName: getWebReleaseServiceName("staging", "c"),
    slot: "c",
  },
] as const;

export const deriveStagingWebReleaseScope = (
  plan: z.infer<typeof webReleasePlanSchema>
) => {
  const { sourceDeployment, updateSlot } = plan;
  if (updateSlot === null || sourceDeployment?.slot === updateSlot) {
    throw new Error("Staging requires a fresh web release slot.");
  }
  if (!sourceDeployment) {
    if (plan.sourceBuildId !== null || plan.manifest.previous !== null) {
      throw new Error("Staging bootstrap requires an empty router.");
    }
    return { excludedSlots: [], promotionSlots: STAGING_WEB_RELEASE_SLOTS };
  }
  return {
    excludedSlots: STAGING_WEB_RELEASE_SLOTS.filter(
      ({ slot }) => slot !== updateSlot
    ),
    promotionSlots: STAGING_WEB_RELEASE_SLOTS.filter(
      ({ slot }) => slot === updateSlot
    ),
  };
};

type WebReleaseSlot = (typeof WEB_RELEASE_SLOTS)[number];

export const assertSstWebReleasePlan = (input: {
  plan: z.infer<typeof webReleasePlanSchema>;
  nativeMode: boolean;
  staging?: boolean;
  cutoverBuildId?: string;
}) => {
  const { plan, nativeMode, cutoverBuildId } = input;
  if (
    input.staging !== true &&
    [
      plan.manifest.current.slot,
      plan.manifest.previous?.slot,
      plan.sourceDeployment?.slot,
    ].includes("c")
  ) {
    throw new Error("The third release slot is reserved for staging.");
  }
  if (
    plan.manifest.current.versionId !== undefined ||
    plan.manifest.previous?.versionId !== undefined ||
    plan.sourceDeployment?.versionId !== undefined
  ) {
    throw new Error("SST requires the legacy web routing manifest.");
  }
  if (
    nativeMode &&
    (plan.updateSlot !== null || cutoverBuildId !== undefined)
  ) {
    throw new Error(
      "Native infrastructure sync requires the same legacy build and skips mail cutover."
    );
  }
};

type WebReleaseScope =
  | {
      kind: "bootstrap";
      excludedSlots: readonly [];
      promotionSlots: typeof WEB_RELEASE_SLOTS;
    }
  | {
      kind: "advance";
      excludedSlots: readonly [WebReleaseSlot];
      promotionSlots: readonly [WebReleaseSlot];
    }
  | {
      kind: "same-build";
      excludedSlots: typeof WEB_RELEASE_SLOTS;
      promotionSlots: readonly [];
    };

export const deriveWebReleaseScope = (
  plan: z.infer<typeof webReleasePlanSchema>
): WebReleaseScope => {
  if (plan.updateSlot === null) {
    return {
      excludedSlots: WEB_RELEASE_SLOTS,
      kind: "same-build",
      promotionSlots: [],
    };
  }
  if (plan.manifest.previous === null) {
    return {
      excludedSlots: [],
      kind: "bootstrap",
      promotionSlots: WEB_RELEASE_SLOTS,
    };
  }
  const [a, b] = WEB_RELEASE_SLOTS;
  return {
    excludedSlots: [plan.manifest.previous.slot === "a" ? a : b],
    kind: "advance",
    promotionSlots: [plan.updateSlot === "a" ? a : b],
  };
};
