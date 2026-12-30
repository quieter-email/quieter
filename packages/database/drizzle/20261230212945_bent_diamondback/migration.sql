-- quieter:contract
-- Totals per payer, kept by triggers. No ledger row is changed or removed.
CREATE TABLE "billingCreditBalance" (
	"microCents" bigint NOT NULL,
	"userId" text PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE "billingPeriodUsage" (
	"billingPeriodStart" timestamp,
	"category" text,
	"chargeableCostMicroCents" bigint NOT NULL,
	"costMicroCents" bigint NOT NULL,
	"kind" text,
	"organizationId" text,
	"providerSubscriptionId" text,
	"beyondPlanMicroCents" bigint NOT NULL,
	"userId" text,
	CONSTRAINT "billingPeriodUsage_pkey" PRIMARY KEY("userId","providerSubscriptionId","billingPeriodStart","organizationId","category","kind")
);
--> statement-breakpoint
CREATE FUNCTION add_billing_usage(event "billingCreditUsageEvent", direction integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  beyond_plan bigint := event."billableCostMicroCents" + coalesce(event."topUpCostMicroCents", 0);
BEGIN
  IF event.scope = 'account' THEN
    INSERT INTO "billingPeriodUsage" AS usage (
      "userId", "providerSubscriptionId", "billingPeriodStart", "organizationId", "category", "kind",
      "beyondPlanMicroCents", "chargeableCostMicroCents", "costMicroCents"
    ) VALUES (
      event."userId", event."providerSubscriptionId", event."billingPeriodStart", event."sourceOrganizationId",
      event.category, coalesce(event.metadata->>'usageKind', event.metadata->>'direction', ''),
      direction * beyond_plan, direction * event."chargeableCostMicroCents", direction * event."costMicroCents"
    )
    ON CONFLICT ("userId", "providerSubscriptionId", "billingPeriodStart", "organizationId", "category", "kind")
    DO UPDATE SET
      "beyondPlanMicroCents" = usage."beyondPlanMicroCents" + excluded."beyondPlanMicroCents",
      "chargeableCostMicroCents" = usage."chargeableCostMicroCents" + excluded."chargeableCostMicroCents",
      "costMicroCents" = usage."costMicroCents" + excluded."costMicroCents";
  END IF;
  IF event."userId" IS NOT NULL AND event."topUpCostMicroCents" > 0 THEN
    INSERT INTO "billingCreditBalance" AS balance ("userId", "microCents")
    VALUES (event."userId", -direction * event."topUpCostMicroCents")
    ON CONFLICT ("userId") DO UPDATE SET "microCents" = balance."microCents" + excluded."microCents";
  END IF;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION count_billing_usage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM add_billing_usage(OLD, -1);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM add_billing_usage(NEW, 1);
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION get_top_up_micro_cents(purchase "billingTopUp") RETURNS bigint
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN purchase.status = 'paid' AND purchase."disputedAt" IS NULL
    THEN (purchase."amountCents" - purchase."reversedCents")::bigint * 1000000
    ELSE 0
  END;
$$;
--> statement-breakpoint
CREATE FUNCTION count_billing_top_up() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  payer text := CASE WHEN TG_OP = 'DELETE' THEN OLD."userId" ELSE NEW."userId" END;
  change bigint := 0;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    change := change - get_top_up_micro_cents(OLD);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    change := change + get_top_up_micro_cents(NEW);
  END IF;
  IF change <> 0 THEN
    INSERT INTO "billingCreditBalance" AS balance ("userId", "microCents")
    VALUES (payer, change)
    ON CONFLICT ("userId") DO UPDATE SET "microCents" = balance."microCents" + excluded."microCents";
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Writers wait until the triggers exist, so every row is counted exactly once.
LOCK TABLE "billingTopUp", "billingCreditUsageEvent" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
INSERT INTO "billingPeriodUsage" (
  "userId", "providerSubscriptionId", "billingPeriodStart", "organizationId", "category", "kind",
  "beyondPlanMicroCents", "chargeableCostMicroCents", "costMicroCents"
)
SELECT
  "userId", "providerSubscriptionId", "billingPeriodStart", "sourceOrganizationId", category,
  coalesce(metadata->>'usageKind', metadata->>'direction', ''),
  sum("billableCostMicroCents" + coalesce("topUpCostMicroCents", 0)), sum("chargeableCostMicroCents"), sum("costMicroCents")
FROM "billingCreditUsageEvent" WHERE scope = 'account' GROUP BY 1, 2, 3, 4, 5, 6;
--> statement-breakpoint
INSERT INTO "billingCreditBalance" ("userId", "microCents")
SELECT "userId", sum(change) FROM (
  SELECT purchase."userId", get_top_up_micro_cents(purchase) AS change FROM "billingTopUp" AS purchase
  UNION ALL
  SELECT "userId", -"topUpCostMicroCents" FROM "billingCreditUsageEvent" WHERE "userId" IS NOT NULL AND "topUpCostMicroCents" > 0
) AS changes GROUP BY "userId";
--> statement-breakpoint
CREATE TRIGGER billing_usage_totals AFTER INSERT OR DELETE OR UPDATE OF
  "billableCostMicroCents", "billingPeriodStart", "category", "chargeableCostMicroCents", "costMicroCents",
  "metadata", "providerSubscriptionId", "scope", "sourceOrganizationId", "topUpCostMicroCents", "userId"
ON "billingCreditUsageEvent" FOR EACH ROW EXECUTE FUNCTION count_billing_usage();
--> statement-breakpoint
CREATE TRIGGER billing_top_up_totals AFTER INSERT OR DELETE OR UPDATE OF
  "amountCents", "disputedAt", "reversedCents", "status"
ON "billingTopUp" FOR EACH ROW EXECUTE FUNCTION count_billing_top_up();
