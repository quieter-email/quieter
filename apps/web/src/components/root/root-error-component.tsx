"use client";

import { isDeploymentAssetError } from "@quieter/app/lib/deployment-errors";
import { Button, LinkButton } from "@quieter/ui/button";
import * as Sentry from "@sentry/react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useEffect } from "react";

import { StatusScreen } from "#/components/root/status-screen";

export const RootErrorComponent = ({ error, reset }: ErrorComponentProps) => {
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/no-event-handler
    if (!import.meta.env.DEV && error !== null) {
      Sentry.captureException(error);
    }
  }, [error]);

  const reloadRequired = isDeploymentAssetError(error);
  const developerMessage =
    import.meta.env.DEV && error instanceof Error && error.message
      ? error.message
      : undefined;

  return (
    <StatusScreen
      actions={
        <>
          <Button
            onClick={() => {
              if (reloadRequired) {
                window.location.reload();
              } else {
                reset();
              }
            }}
          >
            {reloadRequired ? "Reload page" : "Try again"}
          </Button>
          <LinkButton to="/" variant="secondary">
            Back to inbox
          </LinkButton>
          <Button
            nativeButton={false}
            render={
              <a
                aria-label="Contact support"
                href="mailto:support@quieter.email"
              />
            }
            variant="secondary"
          >
            Contact support
          </Button>
        </>
      }
      ghost="5XX"
      danger
      description={
        reloadRequired
          ? "Part of this page could not load. Reload the page to try again."
          : "An error occurred while loading this page. Please try again."
      }
      note={developerMessage}
      title="Something broke on our end."
    />
  );
};
