import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { AuthLayout } from "@quieter/app/components/auth-layout";
import { appName } from "@quieter/app/env";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button } from "@quieter/ui/button";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Text } from "@quieter/ui/text";
import { useEffect, useState } from "react";

type SignInPhase =
  | "idle"
  | "opening"
  | "waiting"
  | "redeeming"
  | "finishing"
  | "retry";

export const DesktopAuthScreen = () => {
  const [phase, setPhase] = useState<SignInPhase>("idle");
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");

  useEffect(
    () =>
      // oxlint-disable-next-line promise/prefer-await-to-callbacks -- Better Auth exposes an authentication event subscription.
      window.onAuthError((error) => {
        setPhase("retry");
        setCode("");
        toastError(error, { boundary: "desktop-auth" });
      }),
    []
  );

  const signIn = async () => {
    setPhase("opening");
    setShowCode(false);
    setCode("");
    try {
      await window.requestAuth();
      setPhase((current) => (current === "opening" ? "waiting" : current));
    } catch (error) {
      setPhase("retry");
      toastError(error, { boundary: "desktop-auth-open-browser" });
    }
  };

  const redeemCode = async () => {
    const token = code.trim();
    if (phase !== "waiting" || token === "") {
      return;
    }
    setPhase("redeeming");
    try {
      await window.authenticate({ token });
      setPhase((current) => (current === "redeeming" ? "finishing" : current));
      setCode("");
    } catch (error) {
      setPhase("retry");
      setCode("");
      toastError(error, { boundary: "desktop-auth-code" });
    }
  };

  const waiting = phase === "waiting" || phase === "redeeming";
  return (
    <AuthLayout title={`Continue to ${appName}`}>
      <Button
        className="mt-8"
        disabled={phase === "redeeming"}
        onClick={() => {
          void signIn();
        }}
        pending={phase === "opening"}
        pendingLabel="Opening browser"
        fullWidth
      >
        {phase === "idle" ? "Continue in browser" : "Start a new sign-in"}
        <Icon icon={ArrowUpRight01Icon} />
      </Button>
      {phase === "retry" ? (
        <output className="mt-4 block text-center text-body-sm text-muted-fg">
          Start a new sign-in to get a fresh code in your browser.
        </output>
      ) : null}
      {phase === "finishing" ? (
        <output className="mt-4 block text-center text-body-sm text-muted-fg">
          Finishing sign-in…
        </output>
      ) : null}
      {waiting ? (
        <div className="mt-4 space-y-3">
          <Text
            aria-live="polite"
            className="text-center"
            size="sm"
            tone="muted"
          >
            Finish signing in in your browser.
          </Text>
          <Button
            aria-expanded={showCode}
            disabled={phase === "redeeming"}
            onClick={() => {
              setShowCode(!showCode);
            }}
            fullWidth
            variant="ghost"
          >
            Use a sign-in code
          </Button>
          {showCode ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void redeemCode();
              }}
            >
              <Field>
                <FieldLabel htmlFor="sign-in-code">Sign-in code</FieldLabel>
                <Input
                  autoComplete="off"
                  disabled={phase === "redeeming"}
                  id="sign-in-code"
                  maxLength={4096}
                  onChange={(event) => {
                    setCode(event.target.value);
                  }}
                  value={code}
                />
              </Field>
              <Button
                disabled={!code.trim()}
                pending={phase === "redeeming"}
                pendingLabel="Signing in"
                fullWidth
                type="submit"
                variant="secondary"
              >
                Continue
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}
    </AuthLayout>
  );
};
