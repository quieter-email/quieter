import { splitMailAddressList } from "@quieter/mail/compose/schema";

export const MANAGED_ENVELOPE_TO_HEADER = "x-quieter-envelope-to";

export const getManagedDeliveredTo = (
  headers: { name: string; value: string }[]
): string[] => {
  const envelope = headers.filter(
    ({ name }) => name.toLowerCase() === MANAGED_ENVELOPE_TO_HEADER
  );
  const deliveryHeaders =
    envelope.length > 0
      ? envelope
      : headers.filter(({ name }) => name.toLowerCase() === "delivered-to");
  return deliveryHeaders.flatMap(({ value }) => splitMailAddressList(value));
};
