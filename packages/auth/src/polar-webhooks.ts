import {
  billingPolarSubscriptionSchema,
  syncBillingSubscription,
} from "@quieter/billing/subscription-sync";
import {
  syncTopUpDispute,
  syncTopUpOrder,
  topUpDisputeSchema,
  topUpOrderSchema,
} from "@quieter/billing/top-ups";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { Webhook } from "standardwebhooks";
import { z } from "zod";

// Local safety policy, not a provider payload-size guarantee.
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;

const subscriptionEvents = new Set([
  "subscription.active",
  "subscription.canceled",
  "subscription.created",
  "subscription.cycled",
  "subscription.migrated",
  "subscription.past_due",
  "subscription.paused",
  "subscription.resumed",
  "subscription.revoked",
  "subscription.uncanceled",
  "subscription.updated",
]);

const orderEvents = new Set(["order.paid", "order.refunded", "order.updated"]);
const disputeEvents = new Set(["dispute.created", "dispute.updated"]);

const webhookPayloadSchema = z.object({ data: z.unknown(), type: z.string() });

export const handlePolarWebhookRequest = async (request: Request) => {
  const secret = serverEnv.POLAR_WEBHOOK_SECRET;
  if (secret === undefined || secret === "") {
    return new Response("Not Found", { status: 404 });
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      headers: { Allow: "POST" },
      status: 405,
    });
  }

  const declaredLength = request.headers.get("content-length");
  if (
    declaredLength !== null &&
    /^\d+$/u.test(declaredLength) &&
    Number(declaredLength) > MAX_WEBHOOK_BODY_BYTES
  ) {
    return new Response("Request body too large", { status: 413 });
  }

  const chunks: Uint8Array[] = [];
  if (request.body !== null) {
    const reader = request.body.getReader();
    let totalBytes = 0;
    try {
      while (true) {
        // Read serially so no further bytes are retained after overflow.
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        totalBytes += value.byteLength;
        if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
          try {
            await reader.cancel();
          } catch {
            // A transport cancellation failure must not replace the rejection.
          }
          return new Response("Request body too large", { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const headers = Object.fromEntries(request.headers);
  let payload: unknown;
  try {
    payload = new Webhook(secret).verify(Buffer.concat(chunks), headers);
  } catch {
    return new Response("Invalid webhook signature", { status: 403 });
  }

  const parsedPayload = webhookPayloadSchema.safeParse(payload);
  if (!parsedPayload.success) {
    return new Response("Invalid webhook payload", { status: 400 });
  }
  const { data, type } = parsedPayload.data;
  if (orderEvents.has(type) || disputeEvents.has(type)) {
    try {
      await (orderEvents.has(type)
        ? syncTopUpOrder(topUpOrderSchema.parse(data))
        : syncTopUpDispute(topUpDisputeSchema.parse(data)));
      return Response.json({ received: true });
    } catch (error) {
      reportError(error, { operation: "billing:top-up-webhook" });
      return new Response("Could not synchronize credits", { status: 500 });
    }
  }
  if (!subscriptionEvents.has(type)) {
    return Response.json({ received: true });
  }

  try {
    const subscription = billingPolarSubscriptionSchema.parse(data);
    const result = await syncBillingSubscription(subscription);
    if (!result.synced) {
      return new Response("Could not synchronize subscription", {
        status: 500,
      });
    }
    return Response.json({ received: true });
  } catch (error) {
    reportError(error, { operation: "billing:subscription-webhook" });
    return new Response("Could not synchronize subscription", { status: 500 });
  }
};
