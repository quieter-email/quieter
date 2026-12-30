"use client";

import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { workspaceRouteApi } from "@quieter/app/lib/route-apis";
import { BILLING_PRODUCTS } from "@quieter/billing/plans";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

export const BillingCheckoutResultNotice = ({
  attempt = 0,
  billing,
  checkoutId,
  onDismiss,
}: {
  /** Raise this to check the same checkout again. */
  attempt?: number;
  billing?: "canceled" | "simulated" | "success";
  checkoutId?: string;
  onDismiss: () => Promise<void> | void;
}) => {
  const queryClient = useQueryClient();
  const handled = useRef<string | null>(null);
  const isMounted = useRef(false);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const { mutate: syncCheckout } = useMutation({
    ...orpc.billing.syncCheckout.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback:
          "Could not check your checkout. Reload this page to try again.",
      });
    },
    onSuccess: async (result, input) => {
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
          queryKey: ["organization-mail-usage"],
        });
        // The return stays pending until the new plan is loaded, so checkout is
        // never offered again in between.
        await queryClient.invalidateQueries({
          queryKey: USER_BILLING_QUERY_KEY,
        });
      } else if (result.status === "simulated") {
        toast.message("Local billing simulation. No purchase was made.");
      } else {
        toast.message("Checkout expired or was canceled.");
      }
      // A slow check must not navigate someone back to the page they left.
      if (isMounted.current) {
        await onDismiss();
      }
    },
  });

  useEffect(() => {
    if (billing === undefined) {
      handled.current = null;
      return;
    }
    const result = `${billing}:${checkoutId ?? ""}:${attempt}`;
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
    void onDismiss();
  }, [attempt, billing, checkoutId, onDismiss, syncCheckout]);

  return null;
};

/** Confirms bought credits when the buyer returns from checkout. */
const TopUpResultNotice = ({
  onDismiss,
  topUp,
}: {
  onDismiss: () => void;
  topUp?: string;
}) => {
  const queryClient = useQueryClient();
  const handled = useRef<string | null>(null);
  const { mutate: confirm } = useMutation({
    ...orpc.billing.confirmTopUp.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback:
          "Could not check your payment. Reload this page to try again.",
      });
    },
    onSuccess: async (result, input) => {
      if (result.status === "pending") {
        toast.message("Your payment is awaiting confirmation.", {
          action: {
            label: "Check again",
            onClick: () => {
              confirm(input);
            },
          },
        });
        return;
      }
      if (result.status === "paid") {
        toast.success(`$${result.amountCents / 100} of credits added.`);
      } else {
        toast.message(
          "We received your payment and are reviewing it. Contact support if your credits do not appear."
        );
      }
      onDismiss();
      await queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
    },
  });

  useEffect(() => {
    if (topUp === undefined || handled.current === topUp) {
      return;
    }
    handled.current = topUp;
    confirm({ id: topUp });
  }, [confirm, topUp]);

  return null;
};

export const BillingCheckoutResult = () => {
  const navigate = useNavigate();
  const { billing, checkoutId, topUp } = workspaceRouteApi.useSearch();
  // Mail may replace the URL at the same time and bring the result back, so
  // every URL change clears it again.
  const href = useLocation({ select: (location) => location.href });
  const result = [billing, checkoutId, topUp].join(":");
  const [dismissedResult, setDismissedResult] = useState<string | null>(null);
  const isDismissed =
    dismissedResult === result &&
    (billing !== undefined || checkoutId !== undefined || topUp !== undefined);
  const onDismiss = useCallback(() => {
    setDismissedResult(result);
  }, [result]);
  useEffect(() => {
    if (!isDismissed) {
      return;
    }
    void navigate({
      replace: true,
      resetScroll: false,
      search: (previous) => {
        const next = {
          ...previous,
          billing: undefined,
          checkoutId: undefined,
          topUp: undefined,
        };
        Reflect.deleteProperty(next, "customer_session_token");
        return next;
      },
      to: ".",
    });
  }, [href, isDismissed, navigate]);

  return (
    <>
      <BillingCheckoutResultNotice
        billing={billing}
        checkoutId={checkoutId}
        onDismiss={onDismiss}
      />
      <TopUpResultNotice onDismiss={onDismiss} topUp={topUp} />
    </>
  );
};
