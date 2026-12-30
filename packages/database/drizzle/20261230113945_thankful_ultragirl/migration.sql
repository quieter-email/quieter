CREATE TABLE "billingTopUp" (
	"amountCents" integer NOT NULL,
	"checkoutId" text,
	"createdAt" timestamp NOT NULL,
	"disputedAt" timestamp,
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"orderId" text CONSTRAINT "billing_top_up_order_unique" UNIQUE,
	"paidAt" timestamp,
	"reversedCents" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"updatedAt" timestamp NOT NULL,
	"userId" text NOT NULL,
	CONSTRAINT "billing_top_up_amount_check" CHECK ("amountCents" > 0 and "reversedCents" between 0 and "amountCents"),
	CONSTRAINT "billing_top_up_kind_check" CHECK ("kind" in ('auto', 'manual')),
	CONSTRAINT "billing_top_up_status_check" CHECK ("status" in ('failed', 'held', 'paid', 'pending'))
);
--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "autoTopUpAmountCents" integer;--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "autoTopUpEnabled" boolean;--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "autoTopUpMonthlyLimitCents" integer;--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "autoTopUpThresholdCents" integer;--> statement-breakpoint
ALTER TABLE "billingAccountSettings" ADD COLUMN "topUpsBlockedAt" timestamp;--> statement-breakpoint
ALTER TABLE "billingCreditUsageEvent" ADD COLUMN "topUpCostMicroCents" bigint;--> statement-breakpoint
CREATE INDEX "billing_top_up_user_created_idx" ON "billingTopUp" ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_top_up_running_auto_unique" ON "billingTopUp" ("userId") WHERE "kind" = 'auto' and "status" = 'pending';