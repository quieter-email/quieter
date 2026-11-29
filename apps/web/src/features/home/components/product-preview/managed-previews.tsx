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
    <div className="flex gap-5 border-b border-border px-5 py-3 text-body-sm md:px-6 md:py-4">
      <span className="text-fg">send.ts</span>
      <span className="text-muted-fg">curl</span>
      <span className="text-muted-fg">MCP</span>
    </div>
    <pre className="overflow-hidden p-5 font-mono text-body-sm/5 text-muted-fg md:p-6 md:text-body/6">
      <code>
        <CodeToken tone="keyword">import</CodeToken>
        {" { Quieter } "}
        <CodeToken tone="keyword">from</CodeToken>{" "}
        <CodeToken tone="string">&quot;quieter&quot;</CodeToken>
        {";\n\n"}
        <CodeToken tone="keyword">const</CodeToken> quieter ={" "}
        <CodeToken tone="keyword">new</CodeToken>{" "}
        <CodeToken tone="name">Quieter</CodeToken>
        {"({ apiKey });\n"}
        <CodeToken tone="keyword">await</CodeToken> quieter.
        <CodeToken tone="call">send</CodeToken>
        {"({\n  from: "}
        <CodeToken tone="string">
          &quot;Acme &lt;hello@acme.com&gt;&quot;
        </CodeToken>
        {",\n  to: "}
        <CodeToken tone="string">&quot;maya@example.com&quot;</CodeToken>
        {",\n  subject: "}
        <CodeToken tone="string">&quot;Your receipt&quot;</CodeToken>
        {",\n  text: "}
        <CodeToken tone="string">&quot;Your receipt is ready.&quot;</CodeToken>
        {",\n  html: receipt,\n});"}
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
] satisfies { address: string; status: string; tone: StatusTone }[];

export const DeliveryPreview = () => (
  <div className="flex flex-col gap-1">
    <div className="flex items-baseline justify-between gap-3 px-4 py-3 text-body-sm">
      <span className="text-fg">Delivery</span>
      <span className="text-muted-fg">Last 24 hours</span>
    </div>
    <div className="grid grid-cols-3 gap-2 px-2 pb-2">
      {deliveryStats.map((stat) => (
        <div
          className="flex min-w-0 flex-col gap-1 rounded-lg bg-section px-4 py-3.5"
          key={stat.value}
        >
          <span className="truncate text-caption text-muted-fg">
            <ResponsiveCopy {...stat.label} />
          </span>
          <span className="text-title-md text-fg tabular-nums">
            {stat.value}
          </span>
        </div>
      ))}
    </div>
    <ul className="flex flex-col gap-1">
      {deliveryRecipients.map((recipient, index) => (
        <li
          className={cn(
            "flex min-w-0 items-center justify-between gap-3 rounded-md px-4 py-2.5",
            {
              "bg-section": index === 1,
              "home-wide": index === deliveryRecipients.length - 1,
            }
          )}
          key={recipient.address}
        >
          <span className="truncate text-body text-fg">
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
    {rows.map((row, index) => (
      <li
        className={cn(
          "flex min-w-0 items-center justify-between gap-3 rounded-md px-3.5 py-2.5",
          { "bg-section": index === 0 }
        )}
        key={row.key}
      >
        <span
          className={cn("truncate text-fg", {
            "font-mono text-body-sm/5": mono,
            "text-body/5": !mono,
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
