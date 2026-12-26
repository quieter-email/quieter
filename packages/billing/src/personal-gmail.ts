import { aiCreditReservation } from "@quieter/database/schema";
import { sql } from "drizzle-orm";

export const isPersonalGmailUsage = sql`starts_with(${aiCreditReservation.id}, 'personal-gmail:')`;
