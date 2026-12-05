CREATE TYPE "mailbox_everyone_role" AS ENUM('reader', 'responder');--> statement-breakpoint
CREATE TABLE "mailboxOwnership" (
	"mailboxId" text PRIMARY KEY,
	"memberId" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mailbox" ADD COLUMN "everyoneRole" "mailbox_everyone_role";--> statement-breakpoint
CREATE INDEX "mailbox_ownership_member_id_idx" ON "mailboxOwnership" ("memberId");--> statement-breakpoint
ALTER TABLE "mailboxOwnership" ADD CONSTRAINT "mailboxOwnership_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "mailboxOwnership" ADD CONSTRAINT "mailboxOwnership_memberId_member_id_fkey" FOREIGN KEY ("memberId") REFERENCES "member"("id");