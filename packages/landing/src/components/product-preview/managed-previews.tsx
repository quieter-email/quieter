import { cn } from "@quieter/ui/cn";
import type { ComponentProps, ReactNode } from "react";

import { ResponsiveCopy } from "../responsive-copy";

type StatusTone = "blue" | "green" | "orange";

const StatusText = ({
  children,
  tone,
}: {
  children: ReactNode;
  tone: StatusTone;
}) => (
  <span
    className={cn("shrink-0 text-body-sm", {
      "text-q-blue-fg": tone === "blue",
      "text-q-green-fg": tone === "green",
      "text-q-orange-fg": tone === "orange",
    })}
  >
    {children}
  </span>
);

/** Syntax colors reuse the categorical palette. */
const CodeToken = ({
  children,
  tone,
}: {
  children: string;
  tone: "call" | "keyword" | "name" | "string";
}) => (
  <span
    className={cn({
      "text-fg": tone === "name",
      "text-q-blue-fg": tone === "call",
      "text-q-green-fg": tone === "string",
      "text-q-purple-fg": tone === "keyword",
    })}
  >
    {children}
  </span>
);

export const SendCodePreview = () => (
  <div className="flex min-w-0 flex-col">
    <div className="px-5 pt-5 text-body-sm md:px-6 md:pt-6">
      <span className="text-fg">Send with JavaScript</span>
    </div>
    <pre className="p-5 font-mono text-caption/5 wrap-anywhere whitespace-pre-wrap text-muted-fg md:px-6 lg:text-body-sm/5.5">
      <code>
        <CodeToken tone="keyword">await</CodeToken>{" "}
        <CodeToken tone="call">fetch</CodeToken>({"\n  "}
        <CodeToken tone="string">
          &quot;https://quieter.email/api/send&quot;
        </CodeToken>
        {
          ',\n  {\n    method: "POST",\n    headers: {\n      Authorization: "Bearer " + apiKey,\n      "Quieter-Version": "2026-10",\n      "Content-Type": "application/json",\n      "Idempotency-Key": orderId,\n    },\n    body: JSON.stringify({\n      from: '
        }
        <CodeToken tone="string">
          &quot;Acme &lt;hello@acme.com&gt;&quot;
        </CodeToken>
        {",\n      to: "}
        <CodeToken tone="string">&quot;maya@example.com&quot;</CodeToken>
        {",\n      subject: "}
        <CodeToken tone="string">&quot;Your receipt&quot;</CodeToken>
        {",\n      text: "}
        <CodeToken tone="string">&quot;Your receipt is ready.&quot;</CodeToken>
        {",\n    }),\n  }\n);"}
      </code>
    </pre>
  </div>
);

const deliveryStats = [
  { label: { narrow: "Delivered", wide: "Delivered" }, value: "12,408" },
  { label: { narrow: "Images", wide: "Images loaded" }, value: "61%" },
  { label: { narrow: "Blocked", wide: "Blocked" }, value: "3" },
] satisfies { label: ComponentProps<typeof ResponsiveCopy>; value: string }[];

const deliveryRecipients = [
  { address: "maya@example.com", status: "Delivered", tone: "green" },
  { address: "sam@northwind.io", status: "Images loaded", tone: "blue" },
  { address: "jo@old-domain.net", status: "Bounced, blocked", tone: "orange" },
  { address: "lee@studio.co", status: "Delivered", tone: "green" },
  { address: "alex@example.com", status: "Delivered", tone: "green" },
  { address: "jon@example.com", status: "Images loaded", tone: "blue" },
  { address: "mara@example.com", status: "Delivered", tone: "green" },
] satisfies { address: string; status: string; tone: StatusTone }[];

export const DeliveryPreview = () => (
  <div className="flex flex-col gap-1">
    <div className="flex items-baseline justify-between gap-3 px-4 py-3 text-body-sm">
      <span className="text-fg">Delivery</span>
      <span className="text-muted-fg">Last 24 hours</span>
    </div>
    <div className="mx-2 grid grid-cols-3 gap-2 rounded-md bg-section px-3 py-3.5">
      {deliveryStats.map((stat) => (
        <div className="flex min-w-0 flex-col gap-1" key={stat.value}>
          <span className="truncate text-caption text-muted-fg">
            <ResponsiveCopy {...stat.label} />
          </span>
          <span className="text-title-sm text-fg tabular-nums">
            {stat.value}
          </span>
        </div>
      ))}
    </div>
    <ul className="flex flex-col gap-1">
      {deliveryRecipients.map((recipient, index) => (
        <li
          className={cn(
            "flex min-w-0 items-center justify-between gap-3 px-4 py-2.5",
            {
              "home-wide": index >= 3,
            }
          )}
          key={recipient.address}
        >
          <span className="truncate text-body text-fg lg:text-body-sm">
            {recipient.address}
          </span>
          <StatusText tone={recipient.tone}>{recipient.status}</StatusText>
        </li>
      ))}
    </ul>
  </div>
);

/** A quiet two-column list, used for shared inboxes and domain records. */
export const KeyValueListPreview = ({
  mono = false,
  rows,
}: {
  mono?: boolean;
  rows: {
    key: string;
    tone?: StatusTone;
    value: string | ComponentProps<typeof ResponsiveCopy>;
  }[];
}) => (
  <ul className="flex flex-col gap-0.5">
    {rows.map((row) => (
      <li
        className="flex min-w-0 items-center justify-between gap-3 py-2.5"
        key={row.key}
      >
        <span
          className={cn("truncate text-fg", {
            "font-mono text-body-sm/5": mono,
            "text-body/5 lg:text-body-sm/5": !mono,
          })}
        >
          {row.key}
        </span>
        {row.tone === undefined ? (
          <span className="shrink-0 text-body-sm/5 text-muted-fg">
            {typeof row.value === "string" ? (
              row.value
            ) : (
              <ResponsiveCopy {...row.value} />
            )}
          </span>
        ) : (
          <StatusText tone={row.tone}>
            {typeof row.value === "string" ? (
              row.value
            ) : (
              <ResponsiveCopy {...row.value} />
            )}
          </StatusText>
        )}
      </li>
    ))}
  </ul>
);
