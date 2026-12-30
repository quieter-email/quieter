CREATE TABLE "mailReceiptRoute" (
	"domain" text PRIMARY KEY,
	"rule" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "mail_receipt_route_rule_idx" ON "mailReceiptRoute" ("rule");