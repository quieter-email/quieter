"use client";

import {
  ACCEPTED_DELIVERY_LABEL,
  DELIVERY_PILL_TONES,
  getAggregateDeliveryStatus,
  getDeliveryActionGuidance,
  getDeliveryStatusDescription,
  getDeliveryStatusLabel,
  getDeliveryStatusTone,
  getRecipientDeliveryEvents,
  hasDeliveryDiagnostics,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import type {
  MessageDeliveryEvent,
  MessageDeliveryRecipient,
  MessageDeliveryResult,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import { getMessageDeliveryOptions } from "@quieter/app/features/message-delivery/domain/message-delivery-query";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@quieter/ui/accordion";
import { Button } from "@quieter/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Pill } from "@quieter/ui/pill";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { useQuery } from "@tanstack/react-query";

const eventTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const DiagnosticRow = ({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) => {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") {
    return null;
  }

  return (
    <p className="text-caption text-muted-fg">
      <span className="font-medium text-fg">{label}: </span>
      <span className="wrap-break-word">{trimmed}</span>
    </p>
  );
};

const DeliveryEventRow = ({ event }: { event: MessageDeliveryEvent }) => (
  <li className="space-y-1 border-t border-border pt-2 first:border-t-0 first:pt-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="text-body text-fg">
        {getDeliveryStatusLabel(event.eventType)}
      </span>
      <span className="text-caption text-muted-fg">
        {eventTimeFormatter.format(event.occurredAt)}
      </span>
    </div>

    {hasDeliveryDiagnostics(event) ? (
      <Collapsible>
        <CollapsibleTrigger
          // oxlint-disable-next-line shadcn/no-restyle -- Technical details keeps its caption-link treatment.
          className="rounded-sm text-caption text-muted-fg underline underline-offset-2 hover:text-fg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
        >
          Technical details
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-1 pt-1.5">
              <DiagnosticRow label="Reason" value={event.reason} />
              <DiagnosticRow label="Status" value={event.providerStatus} />
              <DiagnosticRow label="Diagnostic" value={event.diagnosticCode} />
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    ) : null}
  </li>
);

const DeliveryRecipientItem = ({
  events,
  recipient,
}: {
  events: readonly MessageDeliveryEvent[];
  recipient: MessageDeliveryRecipient;
}) => {
  const recipientEvents = getRecipientDeliveryEvents(
    events,
    recipient.recipient
  );

  return (
    <AccordionItem value={recipient.recipient}>
      <AccordionHeader>
        <AccordionTrigger>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-normal text-fg">
              {recipient.recipient}
            </span>
            <Pill
              tone={
                DELIVERY_PILL_TONES[getDeliveryStatusTone(recipient.status)]
              }
            >
              {getDeliveryStatusLabel(recipient.status)}
            </Pill>
            <span className="text-caption font-normal text-muted-fg">
              {eventTimeFormatter.format(recipient.lastEventAt)}
            </span>
          </span>
        </AccordionTrigger>
      </AccordionHeader>

      <AccordionPanel>
        {getDeliveryActionGuidance(recipient.status) !== null && (
          <p className="mb-2 text-caption text-fg">
            {getDeliveryActionGuidance(recipient.status)}
          </p>
        )}
        {recipientEvents.length > 0 ? (
          <ul className="space-y-2">
            {recipientEvents.map((event) => (
              <DeliveryEventRow
                event={event}
                key={`${event.eventType}-${event.occurredAt.toISOString()}`}
              />
            ))}
          </ul>
        ) : (
          <p className="text-body text-muted-fg">No events recorded yet.</p>
        )}
      </AccordionPanel>
    </AccordionItem>
  );
};

const DeliveryRecipients = ({
  delivery,
}: {
  delivery: MessageDeliveryResult;
}) => {
  if (delivery.recipients.length === 0) {
    return (
      <p className="text-body text-muted-fg">
        Recipient updates appear here once the receiving mail servers respond.
      </p>
    );
  }

  return (
    <Accordion
      // oxlint-disable-next-line shadcn/no-restyle -- Delivery list keeps its recipient stack.
      className="space-y-2"
    >
      {delivery.recipients.map((recipient) => (
        <DeliveryRecipientItem
          events={delivery.events}
          key={recipient.recipient}
          recipient={recipient}
        />
      ))}
    </Accordion>
  );
};

export const MessageDeliverySection = ({
  enabled,
  mailboxId,
  messageId,
}: {
  enabled: boolean;
  mailboxId: string;
  messageId: string;
}) => {
  const {
    data: delivery,
    error: deliveryError,
    isError: isDeliveryError,
    isPending: isDeliveryPending,
    isFetching,
    refetch,
  } = useQuery(getMessageDeliveryOptions(mailboxId, messageId, enabled));

  if (!enabled || delivery === null) {
    return null;
  }

  const status =
    delivery === undefined
      ? null
      : getAggregateDeliveryStatus(delivery.recipients);
  const summaryLabel =
    status === null ? ACCEPTED_DELIVERY_LABEL : getDeliveryStatusLabel(status);

  return (
    <section className="space-y-3">
      <Text as="h3" size="sm" weight="medium">
        {delivery?.deliveryTrackingAvailable === false
          ? "Activity"
          : "Delivery"}
      </Text>

      {isDeliveryPending ? (
        <p className="text-body text-muted-fg">Loading delivery status…</p>
      ) : null}

      {isDeliveryError ? (
        <div className="flex flex-wrap items-center gap-2">
          <Text tone="destructive">
            {deliveryError.message || "Could not load delivery status."}
          </Text>
          <Button
            onClick={() => void refetch()}
            pending={isFetching}
            size="sm"
            variant="secondary"
          >
            Retry
          </Button>
        </div>
      ) : null}

      {delivery === undefined ? null : (
        <>
          {delivery.deliveryTrackingAvailable ? (
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={DELIVERY_PILL_TONES[getDeliveryStatusTone(status)]}>
                {summaryLabel}
              </Pill>
              <span className="text-body text-muted-fg">
                {getDeliveryStatusDescription(status)}
              </span>
            </div>
          ) : null}

          {delivery.deliveryTrackingAvailable ? (
            <DeliveryRecipients delivery={delivery} />
          ) : null}
          {delivery.openTracking === null ? null : (
            <Surface variant="detail">
              <div className="space-y-3">
                <Text size="sm" weight="medium">
                  {delivery.openTracking.reportedLoadCount === 0
                    ? "No image loads reported"
                    : `${delivery.openTracking.reportedLoadCount.toLocaleString()} image ${delivery.openTracking.reportedLoadCount === 1 ? "load" : "loads"} reported`}
                </Text>
                <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
                  {delivery.openTracking.firstLoadedAt === null ? null : (
                    <div className="contents">
                      <dt className="text-muted-fg">First load</dt>
                      <dd className="text-fg">
                        {eventTimeFormatter.format(
                          delivery.openTracking.firstLoadedAt
                        )}
                      </dd>
                    </div>
                  )}
                  {delivery.openTracking.lastLoadedAt === null ? null : (
                    <div className="contents">
                      <dt className="text-muted-fg">Latest load</dt>
                      <dd className="text-fg">
                        {eventTimeFormatter.format(
                          delivery.openTracking.lastLoadedAt
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
                <Text size="caption" tone="muted">
                  Approximate activity. Loads may be automated or blocked and do
                  not confirm reading or identify a reader.
                </Text>
              </div>
            </Surface>
          )}
        </>
      )}
    </section>
  );
};
