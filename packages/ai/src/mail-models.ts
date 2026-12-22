import { z } from "zod";

export const MAIL_MODEL = "liquid/d1.3-ultra";

export const VERIFICATION_CODE_MODEL = "liquid/d1.2";

export const recordedMailModelSchema = z.enum([
  MAIL_MODEL,
  VERIFICATION_CODE_MODEL,
  "liquid/d1.2-ultra",
]);
