CREATE TABLE "profilePicture" (
	"id" text PRIMARY KEY,
	"image" text NOT NULL,
	"mailboxId" text UNIQUE,
	"organizationId" text UNIQUE,
	"userId" text UNIQUE,
	CONSTRAINT "profile_picture_owner_check" CHECK (num_nonnulls("mailboxId", "organizationId", "userId") = 1)
);
--> statement-breakpoint
ALTER TABLE "profilePicture" ADD CONSTRAINT "profilePicture_mailboxId_mailbox_id_fkey" FOREIGN KEY ("mailboxId") REFERENCES "mailbox"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "profilePicture" ADD CONSTRAINT "profilePicture_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "profilePicture" ADD CONSTRAINT "profilePicture_userId_user_id_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;