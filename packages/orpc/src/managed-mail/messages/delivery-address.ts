import type { ManagedMailHeader } from "@quieter/database/schema";

export const MANAGED_ENVELOPE_TO_HEADER = "x-quieter-envelope-to";

export const getManagedDeliveredTo = (headers: ManagedMailHeader[]): string[] =>
  headers
    .filter(
      ({ name, source }) =>
        source === "envelope" && name === MANAGED_ENVELOPE_TO_HEADER
    )
    .map(({ value }) => value);
