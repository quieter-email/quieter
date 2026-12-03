import { getSafeAuthReturnTo } from "@quieter/app/lib/return-to";
import {
  getPreviewApiDenial,
  getPreviewMagicLinkTarget,
  getSitePasswordToken,
  isCorrectSitePassword,
  magicLinkResumeCookie,
  parseSiteCookies,
  sitePasswordCookieName,
  sitePasswordMaxAgeSeconds,
} from "@quieter/auth/site-password";
import { createFileRoute } from "@tanstack/react-router";

import {
  FormDataRequestTooLargeError,
  PUBLIC_FORM_BODY_LIMIT_BYTES,
  readLimitedFormData,
} from "#/lib/limited-form-data.server";

export const Route = createFileRoute("/api/site-password")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const magicLink = url.searchParams.get("magicLink");
        if (magicLink === null) {
          return new Response(null, { status: 404 });
        }

        const continuing = magicLink === "continue";
        const cookies = parseSiteCookies(request.headers.get("cookie"));
        const token = continuing
          ? cookies[magicLinkResumeCookie.name]
          : magicLink;
        const target = getPreviewMagicLinkTarget(token);
        const gated = (await getPreviewApiDenial(request)) !== null;
        const headers = new Headers({
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        });

        if (target === null || token === undefined) {
          headers.set(
            "location",
            gated
              ? "/site-password?returnTo=%2Fauth%3Ferror%3DINVALID_TOKEN"
              : "/auth?error=INVALID_TOKEN"
          );
        } else if (gated) {
          const wall = new URL("/site-password", url);
          wall.searchParams.set(
            "returnTo",
            `${magicLinkResumeCookie.path}?magicLink=continue`
          );
          headers.set("location", `${wall.pathname}${wall.search}`);
          if (!continuing) {
            headers.set(
              "set-cookie",
              serializeMagicLinkResumeCookie(token, request.url)
            );
          }
        } else {
          headers.set("location", target);
        }
        if (continuing && (!gated || target === null)) {
          headers.set(
            "set-cookie",
            serializeMagicLinkResumeCookie("", request.url)
          );
        }

        return new Response(null, { headers, status: 302 });
      },
      POST: async ({ request }) => {
        let formData: FormData;
        try {
          formData = await readLimitedFormData(
            request,
            PUBLIC_FORM_BODY_LIMIT_BYTES
          );
        } catch (error) {
          if (error instanceof FormDataRequestTooLargeError) {
            return new Response("Request body too large.", { status: 413 });
          }
          throw error;
        }
        const password = formData.get("password");
        const returnTo = getSafeReturnTo(formData.get("returnTo"), request);
        const token = getSitePasswordToken();

        if (
          typeof password !== "string" ||
          token === null ||
          token === undefined ||
          token === "" ||
          !isCorrectSitePassword(password)
        ) {
          return redirectWithPasswordError(returnTo, request.url);
        }

        return new Response(null, {
          headers: {
            location: returnTo,
            "set-cookie": serializeSitePasswordCookie(token, request.url),
          },
          status: 302,
        });
      },
    },
  },
});

const getSafeReturnTo = (
  value: FormDataEntryValue | null,
  request: Request
) => {
  let returnTo: string | null;
  if (typeof value === "string") {
    returnTo = value;
  } else {
    const referer = request.headers.get("referer") ?? request.url;
    returnTo = URL.canParse(referer)
      ? new URL(referer).searchParams.get("returnTo")
      : null;
  }

  return getSafeAuthReturnTo(returnTo) ?? "/";
};

const redirectWithPasswordError = (returnTo: string, requestUrl: string) => {
  const url = new URL("/site-password", requestUrl);
  url.searchParams.set("returnTo", returnTo);
  url.searchParams.set("sitePasswordError", "1");

  return new Response(null, {
    headers: {
      location: `${url.pathname}${url.search}${url.hash}`,
    },
    status: 302,
  });
};

const serializeSitePasswordCookie = (token: string, requestUrl: string) => {
  const secureCookie = isSecureRequest(requestUrl) ? "; Secure" : "";

  return [
    `${sitePasswordCookieName}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${sitePasswordMaxAgeSeconds}`,
    secureCookie,
  ]
    .filter(Boolean)
    .join("; ");
};

const isSecureRequest = (requestUrl: string) =>
  new URL(requestUrl).protocol === "https:";

const serializeMagicLinkResumeCookie = (token: string, requestUrl: string) =>
  [
    `${magicLinkResumeCookie.name}=${token}`,
    `Path=${magicLinkResumeCookie.path}`,
    `Max-Age=${token ? magicLinkResumeCookie.maxAge : 0}`,
    "HttpOnly",
    "SameSite=Lax",
    ...(isSecureRequest(requestUrl) ? ["Secure"] : []),
  ].join("; ");
