-- quieter:contract
-- Gmail settings saved before Gmail inherited team defaults stay explicit.
-- Saved "on" values already read as explicit through the legacy columns.
INSERT INTO "mailboxAutomationSettings" (
	"mailboxId",
	"autoLabelOverride",
	"createdAt",
	"updatedAt"
)
SELECT setting."mailboxId", false, now(), now()
FROM "gmailAutoLabelSettings" AS setting
INNER JOIN "mailbox"
	ON "mailbox"."id" = setting."mailboxId"
	AND "mailbox"."provider" = 'gmail'
WHERE setting."enabled" = false
ON CONFLICT ("mailboxId") DO UPDATE SET "autoLabelOverride" = false
WHERE "mailboxAutomationSettings"."autoLabelOverride" IS NULL
	AND "mailboxAutomationSettings"."autoLabelEnabled" = false;
--> statement-breakpoint
UPDATE "mailboxAutomationSettings" AS settings
SET "verificationCodeExtractionOverride" = false
FROM "mailbox"
WHERE "mailbox"."id" = settings."mailboxId"
	AND "mailbox"."provider" = 'gmail'
	AND settings."verificationCodeExtraction" = false
	AND settings."verificationCodeExtractionOverride" IS NULL;
