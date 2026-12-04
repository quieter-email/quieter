import { z } from "zod";

const presets = [1, 7, 14, 30, 90, 180, 365, "mtd", "ytd", "all"] as const;
const utcDate = z.iso.date().refine((date) => date >= "0001-01-01");

export const operationsRangeSchema = z.union([
  z.strictObject({ days: z.literal(presets) }),
  z
    .strictObject({ from: utcDate, to: utcDate })
    .refine(
      ({ from, to }) =>
        from <= to && to <= new Date().toISOString().slice(0, 10),
      {
        message: "Choose an ordered date range ending today or earlier.",
        path: ["to"],
      }
    ),
]);

export type OperationsRange = z.infer<typeof operationsRangeSchema>;

export const resolveOperationsRange = (range: OperationsRange, now: Date) => {
  const today = now.toISOString().slice(0, 10);
  if ("from" in range) {
    return { endDate: range.to, startDate: range.from };
  }
  if (range.days === "all") {
    return { endDate: today, startDate: null };
  }
  const start = new Date(now);
  if (range.days === "ytd") {
    start.setUTCMonth(0, 1);
  } else if (range.days === "mtd") {
    start.setUTCDate(1);
  } else {
    start.setUTCDate(start.getUTCDate() - (range.days - 1));
  }
  return { endDate: today, startDate: start.toISOString().slice(0, 10) };
};
