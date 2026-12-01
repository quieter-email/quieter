"use client";

import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { BILLING_PRODUCTS } from "@quieter/billing/plans";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef } from "react";

export const BillingCheckoutResultNotice = ({
  billing,
  checkoutId,
  onDismiss,
}: {
  billing?: "canceled" | "simulated" | "success";
  checkoutId?: string;
  onDismiss: () => void;
}) => {
  const queryClient = useQueryClient();
  const handled = useRef<string | null>(null);
  const { mutate: syncCheckout } = useMutation({
    ...orpc.billing.syncCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback:
          "Could not check your checkout. Reload this page to try again.",
      });
    },
    onSuccess: (result, input) => {
      const plan =
        result.product === null ? null : BILLING_PRODUCTS[result.product].name;
      if (result.status === "pending") {
        toast.message(`${plan} checkout is awaiting confirmation.`, {
          action: {
            label: "Check again",
            onClick: () => {
              syncCheckout(input);
            },
          },
        });
        return;
      }

      if (result.status === "active") {
        toast.success(`Your ${plan} plan is active.`);
        void queryClient.invalidateQueries({
          queryKey: USER_BILLING_QUERY_KEY,
        });
        void queryClient.invalidateQueries({
          queryKey: ["organization-mail-usage"],
        });
      } else if (result.status === "simulated") {
        toast.message("Local billing simulation. No purchase was made.");
      } else {
        toast.message("Checkout expired or was canceled.");
      }
      onDismiss();
    },
  });

  useEffect(() => {
    if (billing === undefined) {
      handled.current = null;
      return;
    }
    const result = `${billing}:${checkoutId ?? ""}`;
    if (handled.current === result) {
      return;
    }
    handled.current = result;
    if (billing === "success" && checkoutId) {
      syncCheckout({ checkoutId });
      return;
    }
    if (billing === "canceled") {
      toast.message("Checkout canceled.");
    } else if (billing === "simulated") {
      toast.message("Local billing simulation. No purchase was made.");
    }
    onDismiss();
  }, [billing, checkoutId, onDismiss, syncCheckout]);

  return null;
};

export const BillingCheckoutResult = () => {
  const navigate = useNavigate({ from: "/settings" });
  const { billing, checkoutId } = settingsRouteApi.useSearch();
  const onDismiss = useCallback(() => {
    void navigate({
      replace: true,
      search: (previous) => {
        const next = { ...previous, billing: undefined, checkoutId: undefined };
        Reflect.deleteProperty(next, "customer_session_token");
        return next;
      },
      to: ".",
    });
  }, [navigate]);

  return (
    <BillingCheckoutResultNotice
      billing={billing}
      checkoutId={checkoutId}
      onDismiss={onDismiss}
    />
  );
};
