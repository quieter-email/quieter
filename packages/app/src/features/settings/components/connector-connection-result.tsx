"use client";

import {
  connectionResultMessage,
  CONNECTORS_QUERY_KEY,
} from "@quieter/app/lib/connectors-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { rpc } from "@quieter/app/lib/orpc";
import { inboxRouteApi, settingsRouteApi } from "@quieter/app/lib/route-apis";
import { openExternalUrl } from "@quieter/app/runtime";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

const useConnectorFeedback = (
  connector: ConnectionResult | undefined,
  ticket: string | undefined
) => {
  const queryClient = useQueryClient();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (connector === undefined) {
      handled.current = null;
      return;
    }
    const key = `${connector}:${ticket ?? ""}`;
    if (handled.current === key) {
      return;
    }
    handled.current = key;

    const message = connectionResultMessage[connector];
    if (connector === "connected" || connector === "refreshed") {
      toast.success(message);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: CONNECTORS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    } else {
      const feedback = connector === "canceled" ? toast.info : toast.error;
      if (ticket === undefined) {
        feedback(message);
        return;
      }
      const toastId = feedback(message, {
        action: {
          label: "Try again",
          onClick: () => {
            toast.dismiss(toastId);
            void (async () => {
              try {
                const { authorizationUrl } =
                  await rpc.connectors.retryConnection({ ticket });
                await openExternalUrl(authorizationUrl);
              } catch (error) {
                toastError(error, { boundary: "connectors" });
              }
            })();
          },
        },
        duration: 0,
      });
    }
  }, [connector, queryClient, ticket]);
};

export const ConnectorConnectionResult = () => {
  const navigate = useNavigate({ from: "/settings" });
  const { connector, connectorRetry } = settingsRouteApi.useSearch();
  useConnectorFeedback(connector, connectorRetry);
  useEffect(() => {
    if (connector || connectorRetry) {
      void navigate({
        hash: true,
        replace: true,
        search: (previous) => ({
          ...previous,
          connector: undefined,
          connectorRetry: undefined,
        }),
        to: ".",
      });
    }
  }, [connector, connectorRetry, navigate]);
  return null;
};

export const InboxConnectorConnectionResult = () => {
  const navigate = useNavigate({ from: "/" });
  const { connector, connectorRetry } = inboxRouteApi.useSearch();
  useConnectorFeedback(connector, connectorRetry);
  useEffect(() => {
    if (connector || connectorRetry) {
      void navigate({
        hash: true,
        replace: true,
        resetScroll: false,
        search: (previous) => ({
          ...previous,
          connector: undefined,
          connectorRetry: undefined,
        }),
        to: ".",
      });
    }
  }, [connector, connectorRetry, navigate]);
  return null;
};
