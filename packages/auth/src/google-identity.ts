import { verifyGoogleIdToken } from "@better-auth/core/social-providers";
import { z } from "zod";

const googleIdentitySchema = z.object({
  email: z.email(),
  email_verified: z.literal(true),
  name: z.string().optional(),
  picture: z.url().optional(),
  sub: z.string().min(1),
});

export const verifyGoogleIdentity = async (input: {
  audience: string;
  nonce?: string;
  token: string;
}) => googleIdentitySchema.parse(await verifyGoogleIdToken(input));
