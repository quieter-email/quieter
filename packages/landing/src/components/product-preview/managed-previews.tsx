import {
  DELIVERY_PILL_TONES,
  getDeliveryStatusLabel,
  getDeliveryStatusTone,
} from "@quieter/app/features/message-delivery/domain/delivery-status";
import { RecordState } from "@quieter/app/features/settings/components/organization-settings/domain-status";
import { cn } from "@quieter/ui/cn";
import { Pill } from "@quieter/ui/pill";
import {
  SettingsInsetRow,
  SettingsInsetRows,
} from "@quieter/ui/settings-layout";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";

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
  { label: "Sent", value: "12,412" },
  { label: "Delivered", value: "12,408" },
  { label: "Bounced", value: "3" },
];

const emails = [
  {
    address: "maya@example.com",
    status: "delivered",
    subject: "Your receipt",
    time: "10:42",
  },
  {
    address: "sam@example.com",
    status: "delayed",
    subject: "Your order is on its way",
    time: "10:38",
  },
  {
    address: "jo@example.net",
    status: "bounced",
    subject: "Confirm your email",
    time: "10:15",
  },
  {
    address: "lee@example.org",
    status: "delivered",
    subject: "Your receipt",
    time: "09:51",
  },
  {
    address: "alex@example.com",
    status: "delivered",
    subject: "Welcome to Acme",
    time: "09:36",
  },
] as const;

export const DeliveryPreview = () => (
  <div className="flex flex-col gap-1">
    <div className="flex items-baseline justify-between gap-3 px-4 py-3">
      <Text as="h3" size="lg" weight="medium">
        Analytics
      </Text>
      <Text size="sm" tone="muted">
        Last 7 days
      </Text>
    </div>
    <Surface chrome="inset" className="mx-2" variant="detail">
      <dl className="grid grid-cols-3 gap-2">
        {deliveryStats.map((stat) => (
          <div className="flex min-w-0 flex-col gap-2" key={stat.label}>
            <dt className="text-caption text-muted-fg">{stat.label}</dt>
            <dd className="text-title-sm text-fg tabular-nums">{stat.value}</dd>
          </div>
        ))}
      </dl>
    </Surface>
    <Text as="h3" className="mx-4 mt-4 mb-1" size="lg" weight="medium">
      Emails
    </Text>
    <ul className="@container space-y-0.5">
      {emails.map(({ address, status, subject, time }, index) => (
        <li
          className={cn("flex items-center gap-3 px-4 py-2.5", {
            "home-wide": index >= 3,
          })}
          key={address}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Text truncate weight="medium">
              {address}
            </Text>
            <Text size="caption" tone="muted" truncate>
              {subject}
            </Text>
          </div>
          <Pill
            chrome="soft-dot"
            size="xs"
            tone={DELIVERY_PILL_TONES[getDeliveryStatusTone(status)]}
          >
            {status === "bounced" ? "Bounced" : getDeliveryStatusLabel(status)}
          </Pill>
          <Text className="hidden @xs:block" size="caption" tone="muted">
            {time}
          </Text>
        </li>
      ))}
    </ul>
  </div>
);

export const MailboxAccessPreview = () => (
  <SettingsInsetRows density="compact">
    {[
      { name: "Mara Chen", role: "Manager" },
      { name: "Support", role: "Can reply" },
      { name: "Everyone on the team", role: "Can view" },
    ].map(({ name, role }) => (
      <SettingsInsetRow key={name}>
        <Text className="min-w-0 flex-1" size="sm">
          {name}
        </Text>
        <Text size="caption" tone="muted">
          {role}
        </Text>
      </SettingsInsetRow>
    ))}
  </SettingsInsetRows>
);

export const DomainRecordsPreview = () => (
  <SettingsInsetRows density="compact">
    {["MX acme.com", "TXT bounce.acme.com", "TXT _dmarc.acme.com"].map(
      (record) => (
        <SettingsInsetRow key={record}>
          <Text
            className="min-w-0 flex-1 wrap-anywhere"
            family="mono"
            size="caption"
          >
            {record}
          </Text>
          <RecordState message="Verified" ok />
        </SettingsInsetRow>
      )
    )}
  </SettingsInsetRows>
);
