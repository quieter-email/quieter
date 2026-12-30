CREATE TABLE "teamEnvironment" (
	"organizationId" text PRIMARY KEY,
	"holder" text NOT NULL,
	"stagingOrganizationId" text UNIQUE,
	CONSTRAINT "team_environment_holder_check" CHECK ("holder" in ('production', 'staging'))
);
--> statement-breakpoint
ALTER TABLE "teamEnvironment" ADD CONSTRAINT "teamEnvironment_organizationId_organization_id_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;