/** Covers VAT and payment fees on added credits, see docs/billing.md. */
export const AI_COST_RECOVERY_BASIS_POINTS = 5000;

/** The fee before requests started to record their own. */
export const PREVIOUS_AI_COST_RECOVERY_BASIS_POINTS = 1500;

export const applyAiCostRecoveryFee = (
  costMicroCents: number,
  basisPoints = AI_COST_RECOVERY_BASIS_POINTS
) => Math.ceil(costMicroCents * (1 + basisPoints / 10_000));

export const getAiUsageCostMicroCents = (
  costUsd: number,
  basisPoints = AI_COST_RECOVERY_BASIS_POINTS
) => {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    throw new Error("AI provider cost must be a finite positive number.");
  }

  return applyAiCostRecoveryFee(
    Math.round(costUsd * 100 * 1_000_000),
    basisPoints
  );
};

/** A request keeps the fee it was admitted with, however late its cost arrives. */
export const getReservedAiCostMicroCents = (
  account: { aiCostRecoveryBasisPoints?: number } | null,
  costUsd: number
) =>
  costUsd === 0
    ? 0
    : getAiUsageCostMicroCents(
        costUsd,
        account?.aiCostRecoveryBasisPoints ??
          PREVIOUS_AI_COST_RECOVERY_BASIS_POINTS
      );
