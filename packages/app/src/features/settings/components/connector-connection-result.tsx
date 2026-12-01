"use client";

import {
  connectionResultMessage,
  CONNECTORS_QUERY_KEY,
} from "@quieter/app/lib/connectors-query";
import { inboxRouteApi, settingsRouteApi } from "@quieter/app/lib/route-apis";
import type { ConnectionResult } from "@quieter/orpc/desktop-setup-contracts";
import { toast } from "@quieter/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

const useConnectorFeedback = (connector: ConnectionResult | undefined) => {
  const queryClient = useQueryClient();
  const handled = useRef<typeof connector>(undefined);
  useEffect(() => {
    if (handled.current === connector) {
      return;
    }
    handled.current = connector;
    if (connector === undefined) {
      return;
    }

    if (connector === "connected" || connector === "refreshed") {
      toast.success(connectionResultMessage[connector]);
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: CONNECTORS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
    } else if (connector === "canceled") {
      toast.info(connectionResultMessage[connector]);
    } else {
      toast.error(connectionResultMessage[connector]);
    }
  }, [connector, queryClient]);
};

export const ConnectorConnectionResult = () => {
  const navigate = useNavigate({ from: "/settings" });
  const { connector } = settingsRouteApi.useSearch();
  useConnectorFeedback(connector);
  useEffect(() => {
    if (connector) {
      void navigate({
        replace: true,
        search: (previous) => ({ ...previous, connector: undefined }),
        to: ".",
      });
    }
  }, [connector, navigate]);
  return null;
};

export const InboxConnectorConnectionResult = () => {
  const navigate = useNavigate({ from: "/" });
  const { connector } = inboxRouteApi.useSearch();
  useConnectorFeedback(connector);
  useEffect(() => {
    if (connector) {
      void navigate({
        replace: true,
        resetScroll: false,
        search: (previous) => ({ ...previous, connector: undefined }),
        to: ".",
      });
    }
  }, [connector, navigate]);
  return null;
};
