import { z } from "zod";

export const MAIL_MODEL = "liquid/d1.3-ultra";

export const recordedMailModelSchema = z.enum([
  MAIL_MODEL,
  "liquid/d1.2-ultra",
]);
