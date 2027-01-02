"use client";

import { appName, supportEmail } from "@quieter/app/env";
import {
  isDeploymentAssetError,
  isDeploymentRetiredError,
} from "@quieter/app/lib/deployment-errors";
import { Button, LinkButton } from "@quieter/ui/button";
import * as Sentry from "@sentry/react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { useEffect } from "react";

import { StatusScreen } from "#/components/root/status-screen";

import { useSafeReload } from "./deployment-update-dialog";

export const RootErrorComponent = ({ error, reset }: ErrorComponentProps) => {
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/no-event-handler
    if (!import.meta.env.DEV && error !== null) {
      Sentry.captureException(error, { tags: { boundary: "router" } });
    }
  }, [error]);

  const { checking, label, reload, warning } = useSafeReload();
  const retired = isDeploymentRetiredError(error);
  const reloadRequired = retired || isDeploymentAssetError(error);
  const developerMessage =
    import.meta.env.DEV && error instanceof Error && error.message
      ? error.message
      : undefined;

  return (
    <StatusScreen
      actions={
        <>
          <Button
            disabled={checking}
            onClick={() => {
              if (reloadRequired) {
                void reload();
              } else {
                reset();
              }
            }}
          >
            {reloadRequired ? label : "Try again"}
          </Button>
          <LinkButton to="/" variant="secondary">
            Back to inbox
          </LinkButton>
          {supportEmail && (
            <Button
              nativeButton={false}
              render={
                <a
                  aria-label="Contact support"
                  href={`mailto:${supportEmail}`}
                />
              }
              variant="secondary"
            >
              Contact support
            </Button>
          )}
        </>
      }
      ghost={reloadRequired ? "Reload" : "5XX"}
      danger={!reloadRequired}
      description={
        reloadRequired
          ? (warning ??
            `Reload the page to get the latest version of ${appName}.`)
          : "An error occurred while loading this page. Please try again."
      }
      note={developerMessage}
      title={
        reloadRequired ? "Reload to continue" : "Something broke on our end."
      }
    />
  );
};
