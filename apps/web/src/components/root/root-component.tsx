import { Providers } from "@quieter/app/components/providers";
import { toastError } from "@quieter/app/lib/error-toast";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Outlet } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { getGmailSignInError } from "#/lib/gmail-callback-result.functions";
import { GMAIL_SIGN_IN_RESULT_COOKIE } from "#/lib/gmail-sign-in-cookies";

const GmailSignInResult = () => {
  const checked = useRef(false);
  useEffect(() => {
    if (
      checked.current ||
      !document.cookie
        .split("; ")
        .includes(`${GMAIL_SIGN_IN_RESULT_COOKIE}=error`)
    ) {
      return;
    }
    checked.current = true;
    const options = {
      boundary: "gmail-sign-in",
      fallback: "Gmail connection didn’t finish. Please try again.",
      report: false,
    };
    const showError = async () => {
      try {
        const { error, failed } = await getGmailSignInError();
        if (failed) {
          toastError(error, options);
        }
      } catch {
        toastError(null, options);
      }
    };
    void showError();
  }, []);
  return null;
};

export const RootComponent = () => (
  <Providers>
    <FocusIndicators />
    <GmailSignInResult />
    <Outlet />
  </Providers>
);
