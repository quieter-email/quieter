import {
  getMobileAPIOrigin,
  MOBILE_AUTH_CALLBACK_URL,
} from "@quieter/env/mobile";
import {
  CryptoDigestAlgorithm,
  CryptoEncoding,
  digestStringAsync,
  getRandomBytesAsync,
} from "expo-crypto";
import { openAuthSessionAsync } from "expo-web-browser";
import { fetch } from "expo/fetch";
import { z } from "zod";

export const mobileAPIOrigin = getMobileAPIOrigin(
  // oxlint-disable-next-line node/no-process-env -- Expo inlines public values only through direct property access.
  process.env.EXPO_PUBLIC_QUIETER_ORIGIN
);

const sessionCookiePattern =
  /^(?:__Secure-)?better-auth\.session_token=[A-Za-z0-9._%+/=-]+$/u;

const mobileSessionUserSchema = z.object({
  email: z.string(),
  emailVerified: z.boolean(),
  id: z.string().min(1),
  image: z.string().nullable(),
  name: z.string(),
  needsOnboarding: z.boolean(),
  sessionId: z.string().min(1),
});

export type MobileSessionUser = z.infer<typeof mobileSessionUserSchema>;

const requestAuth = async (
  path: string,
  { cookie, body }: { cookie?: string; body?: object } = {}
) =>
  await fetch(new URL(path, mobileAPIOrigin), {
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "omit",
    headers: {
      accept: "application/json",
      ...(cookie === undefined ? {} : { cookie }),
      ...(body === undefined
        ? {}
        : {
            "content-type": "application/json",
            origin: mobileAPIOrigin.origin,
          }),
    },
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });

export const getMobileSessionUser = async (
  cookie: string
): Promise<MobileSessionUser | null> => {
  const response = await requestAuth("/api/desktop/session", { cookie });
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw new Error("Could not verify the session.");
  }
  return mobileSessionUserSchema.nullable().parse(await response.json());
};

export const parseStoredSession = (stored: string) => {
  const [origin, cookie, ...extra] = stored.split("\n");
  return origin === mobileAPIOrigin.origin &&
    cookie !== undefined &&
    extra.length === 0 &&
    sessionCookiePattern.test(cookie)
    ? cookie
    : null;
};

const randomHex = async (length: number) =>
  Array.from(await getRandomBytesAsync(length), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

export const openMobileSignIn = async (): Promise<string | null> => {
  const state = await randomHex(16);
  const verifier = await randomHex(32);
  const challenge = await digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    verifier,
    {
      encoding: CryptoEncoding.BASE64,
    }
  );
  const loginURL = new URL("/desktop/auth", mobileAPIOrigin);
  loginURL.searchParams.set("client_id", "quieter-desktop");
  loginURL.searchParams.set(
    "code_challenge",
    challenge.replaceAll("+", "-").replaceAll("/", "_").replace(/[=]+$/u, "")
  );
  loginURL.searchParams.set("platform", "mobile");
  loginURL.searchParams.set("state", state);

  const result = await openAuthSessionAsync(
    loginURL.href,
    MOBILE_AUTH_CALLBACK_URL
  );
  if (result.type !== "success") {
    return null;
  }
  const [callback, fragment, extra] = result.url.split("#");
  const params = new URLSearchParams(fragment);
  const code = params.get("code");
  if (
    callback !== MOBILE_AUTH_CALLBACK_URL ||
    extra !== undefined ||
    params.size !== 2 ||
    params.get("state") !== state ||
    code === null ||
    !/^[A-Za-z0-9]{32}$/u.test(code)
  ) {
    throw new Error("The browser sign-in could not be verified.");
  }
  const response = await requestAuth("/api/auth/electron/token", {
    body: { code_verifier: verifier, state, token: code },
  });
  const cookies = response.headers.get("set-cookie");
  const cookie = cookies
    ?.split(/,\s*(?=(?:__Secure-)?better-auth\.)/u)
    .map((value) => value.split(";", 1)[0]?.trim())
    .find((value) => value !== undefined && sessionCookiePattern.test(value));
  if (!response.ok || cookie === undefined) {
    throw new Error("The browser sign-in could not be completed.");
  }
  return cookie;
};

export const retireMobileSession = async ({
  cookie,
  user,
}: {
  cookie: string;
  user: MobileSessionUser;
}) => {
  const response = await requestAuth("/api/auth/retire-session", {
    body: { sessionId: user.sessionId },
    cookie,
  });
  if (!response.ok) {
    throw new Error("Could not end the session.");
  }
  z.object({ success: z.literal(true) }).parse(await response.json());
};
