"use client";

import type { WaitlistOutcome } from "@quieter/app/lib/waitlist-outcome";
import { BILLING_PRODUCTS, GMAIL_MAILBOX_LIMITS } from "@quieter/billing/plans";
import {
  getManagedUsageRates,
  SES_INBOUND_CHUNK_BYTES,
} from "@quieter/billing/ses-pricing";
import { cn } from "@quieter/ui/cn";
import { Pill } from "@quieter/ui/pill";
import type { ReactNode } from "react";

import { HomeAtmosphericBackground } from "./lazy-webgl-backgrounds";
import {
  focusConversation,
  PreviewAssistant,
} from "./product-preview/assistant-preview";
import {
  CalendarPreview,
  ComposePreview,
  ReminderPreview,
  SearchPreview,
} from "./product-preview/feature-previews";
import {
  DeliveryPreview,
  KeyValueListPreview,
  SendCodePreview,
} from "./product-preview/managed-previews";
import { ScaledPreview } from "./product-preview/scaled-preview";
import { ResponsiveCopy } from "./responsive-copy";
import { Reveal, RevealChild } from "./reveal";
import { WaitlistForm } from "./waitlist-form";

type HomeFact = {
  description: string;
  title: string;
};

const rates = getManagedUsageRates();
const managedPrice = BILLING_PRODUCTS.managed.monthlyPriceCents / 100;
const sendingRate = `$${rates.messagesPerThousandUsd.toFixed(2)}`;
const inboundProcessingRate = `$${rates.inboundProcessingPerThousandUsd.toFixed(2)}`;
const attachmentRate = `$${rates.attachmentDataPerGbUsd.toFixed(2)}`;

const paths = [
  {
    description: {
      narrow:
        "Connect Gmail accounts within your plan’s limit. Read, search, write, and plan in one workspace.",
      wide: "Connect Gmail accounts within your plan’s limit. Read, search, write, and plan in one quiet workspace, with an assistant that can answer questions about the selected mailbox.",
    },
    eyebrow: "Gmail",
    href: "#gmail",
    link: "Explore Gmail",
    meta: "Free to start",
    rows: [
      {
        key: {
          narrow: "Unified inbox, live updates",
          wide: "Unified inbox with live updates",
        },
        value: {
          narrow: `Up to ${GMAIL_MAILBOX_LIMITS.pro}`,
          wide: `Up to ${GMAIL_MAILBOX_LIMITS.pro} accounts`,
        },
      },
      {
        key: {
          narrow: "Ask about the selected mailbox",
          wide: "Ask about the selected mailbox",
        },
        value: { narrow: "With sources", wide: "With sources" },
      },
      {
        key: {
          narrow: "Snooze, reminders, scheduling",
          wide: "Snooze, reminders, scheduled send",
        },
        value: { narrow: "Built in", wide: "Built in" },
      },
      {
        key: {
          narrow: "Calendar beside your inbox",
          wide: "Calendar beside your inbox",
        },
        value: { narrow: "Google, Outlook", wide: "Google and Outlook" },
      },
    ],
    title: "Gmail, made calm",
    tone: "blue",
  },
  {
    description: {
      narrow:
        "Send transactional mail from your product and host shared inboxes on your own domain.",
      wide: "Send transactional mail from your product and host shared inboxes on your own domain. We run the delivery, you keep the address.",
    },
    eyebrow: "Managed mail",
    href: "#managed-mail",
    link: "Explore managed mail",
    meta: `From $${managedPrice} / month`,
    rows: [
      {
        key: { narrow: "Transactional sending", wide: "Transactional sending" },
        value: {
          narrow: `${sendingRate} / 1,000`,
          wide: `${sendingRate} / 1,000`,
        },
      },
      {
        key: {
          narrow: "Shared inboxes",
          wide: "Shared inboxes on your domain",
        },
        value: { narrow: "Send and receive", wide: "Send and receive" },
      },
      {
        key: { narrow: "Guided DNS setup", wide: "Guided DNS setup" },
        value: { narrow: "Copy records", wide: "Copy the required records" },
      },
      {
        key: { narrow: "Delivery you can see", wide: "Delivery you can see" },
        value: { narrow: "Per message", wide: "Per message" },
      },
    ],
    title: "Managed mail, your domain",
    tone: "green",
  },
] as const;

const smallGmailTiles = [
  {
    description: "Group and color labels. Change labels in bulk.",
    title: "Labels, your way",
  },
  {
    description: "Open the sender’s available unsubscribe option.",
    title: "Unsubscribe",
  },
  { description: "Found in the email, ready to copy.", title: "Sign-in codes" },
  {
    description: "Every past thread with this person.",
    title: "Sender history",
  },
] satisfies HomeFact[];

const assistantFacts = [
  {
    description: "Your rules, in plain words, applied as mail arrives.",
    title: "Automatic labels",
  },
  {
    description: "A separate view for what actually needs you.",
    title: "Important mail",
  },
  {
    description: "Routine tasks done from incoming mail, with review.",
    title: "Mailbox actions",
  },
  {
    description: "Preferences carried forward, always editable.",
    title: "Memory",
  },
  {
    description:
      "Linear, Notion, Todoist, ClickUp, Outlook Calendar, OneDrive.",
    title: "Connected apps",
  },
] satisfies HomeFact[];

const managedFacts = [
  {
    description: "Members, invitations, roles, and divisions.",
    title: "Teams and roles",
  },
  {
    description: "Decide which inbox each address lands in.",
    title: "Mail routing",
  },
  {
    description: "Bounces and complaints stop future sends.",
    title: "Blocked recipients",
  },
  {
    description: "Credits, live usage, and spending limits.",
    title: "Usage and limits",
  },
] satisfies HomeFact[];

const apiCards = [
  {
    code: "https://quieter.email/api/mcp",
    points: [
      "Connect from clients that support Streamable HTTP and OAuth",
      "Review account sends by default",
      "Allow direct sends explicitly or use a team key for automation",
      "Disconnect clients from settings",
    ],
    title: "MCP server",
  },
  {
    code: "GET /openapi.json",
    points: [
      "OpenAPI reference for the transactional API",
      "Send from verified team domains",
      "Team API keys you can rotate anytime",
      "Message status and blocked recipients on demand",
    ],
    title: "Transactional REST API",
  },
];

const smallThingsRows = [
  [
    {
      description: "Public downloads are unavailable during preview.",
      title: "Desktop app preview",
    },
    {
      description: "Every action, a few keys away.",
      title: "Command palette",
    },
    {
      description: "With hints until you know them.",
      title: "Keyboard shortcuts",
    },
  ],
  [
    {
      description: "Light, Dark, Porcelain, Lilac haze, Sand, Sage, and more.",
      title: "Ten themes",
    },
    { description: "One or two panels, your sidebar.", title: "Your layout" },
    { description: "Know who wrote before you read.", title: "Sender logos" },
  ],
  [
    {
      description: "Encrypted credentials, mailboxes only you open.",
      title: "Private by default",
    },
    { description: "Load them, or never.", title: "Remote images, your call" },
    {
      description: "Draft recovery and undo send.",
      title: "Nothing gets lost",
    },
  ],
] satisfies HomeFact[][];

const smallThingsNarrow = [
  {
    description: "Public downloads are unavailable during preview.",
    title: "Desktop app preview",
  },
  {
    description:
      "Light, Dark, Porcelain, Lilac haze, Sand, Sage, and more. One or two panels.",
    title: "Ten themes, your layout",
  },
  {
    description:
      "Encrypted credentials. Remote images off until you allow them.",
    title: "Private by default",
  },
  {
    description: "Undo send and drafts that survive a closed tab.",
    title: "Nothing gets lost",
  },
] satisfies HomeFact[];

const tiers = [
  {
    features: [
      `Up to ${GMAIL_MAILBOX_LIMITS.free} Gmail accounts per team`,
      "Live inbox updates",
      "Calendar, snooze, reminders",
    ],
    name: "Free",
    price: 0,
    tagline: "Gmail, made calm.",
  },
  {
    features: [
      `Up to ${GMAIL_MAILBOX_LIMITS.managed} Gmail accounts per team`,
      "Managed mail and custom domains",
      "Team API keys",
      `$${BILLING_PRODUCTS.managed.creditAmountCents / 100} in credits included`,
    ],
    name: BILLING_PRODUCTS.managed.name,
    price: managedPrice,
    tagline: "Mail on your own domain.",
  },
  {
    features: [
      `Up to ${GMAIL_MAILBOX_LIMITS.pro} Gmail accounts per team`,
      "Everything in Managed",
      "Chat, auto labels, memory, actions",
      `$${BILLING_PRODUCTS.pro.creditAmountCents / 100} in credits included`,
    ],
    name: BILLING_PRODUCTS.pro.name,
    price: BILLING_PRODUCTS.pro.monthlyPriceCents / 100,
    tagline: "Everything, with the assistant.",
  },
] as const;

const TileHeading = ({
  badge,
  description,
  title,
}: {
  badge?: ReactNode;
  description: ReactNode;
  title: string;
}) => (
  <div className="home-tile-heading">
    <h3>
      {title}
      {badge}
    </h3>
    <p>{description}</p>
  </div>
);

const ChapterHeading = ({
  description,
  eyebrow,
  id,
  title,
  tone,
}: {
  description: ReactNode;
  eyebrow: string;
  id: string;
  title: string;
  tone: "blue" | "green";
}) => (
  <Reveal className="home-chapter-heading">
    <div className="home-chapter-title">
      <p
        className={cn("home-eyebrow", {
          "text-q-blue-fg": tone === "blue",
          "text-q-green-fg": tone === "green",
        })}
      >
        {eyebrow}
      </p>
      <h2 className="home-heading" id={id}>
        {title}
      </h2>
    </div>
    <p className="home-chapter-description">{description}</p>
  </Reveal>
);

const FactList = ({
  className,
  facts,
}: {
  className: string;
  facts: HomeFact[];
}) => (
  <Reveal className={className} stagger={0.05}>
    {facts.map((fact) => (
      <RevealChild className="home-fact" key={fact.title}>
        <h3>{fact.title}</h3>
        <p>{fact.description}</p>
      </RevealChild>
    ))}
  </Reveal>
);

const TwoWaysIn = () => (
  <section
    aria-labelledby="home-paths-title"
    className="home-feature home-paths-section"
  >
    <Reveal className="home-feature-heading">
      <h2 className="home-heading" id="home-paths-title">
        Two ways in. One place to work.
      </h2>
      <p className="home-description">
        Start with the mail you already have, or the mail you want to send.
      </p>
    </Reveal>
    <Reveal className="home-paths" stagger={0.08}>
      {paths.map((path) => (
        <RevealChild className="home-tile home-path" key={path.title}>
          <div className="home-path-meta">
            <p
              className={cn("home-eyebrow", {
                "text-q-blue-fg": path.tone === "blue",
                "text-q-green-fg": path.tone === "green",
              })}
            >
              {path.eyebrow}
            </p>
            <p>{path.meta}</p>
          </div>
          <div className="home-path-heading">
            <h3>{path.title}</h3>
            <p>
              <ResponsiveCopy {...path.description} />
            </p>
          </div>
          <dl className="home-path-rows">
            {path.rows.map((row) => (
              <div key={row.key.wide}>
                <dt>
                  <ResponsiveCopy {...row.key} />
                </dt>
                <dd>
                  <ResponsiveCopy {...row.value} />
                </dd>
              </div>
            ))}
          </dl>
          <a className="home-path-link" href={path.href}>
            {path.link} →
          </a>
        </RevealChild>
      ))}
    </Reveal>
  </section>
);

const GmailChapter = () => (
  <section
    aria-labelledby="home-gmail-title"
    className="home-feature home-chapter"
    id="gmail"
  >
    <ChapterHeading
      description="Keep your Gmail account and work from a connected inbox. Quieter syncs and stores copies of the mail it needs for inbox and search."
      eyebrow="Gmail"
      id="home-gmail-title"
      title="Your Gmail accounts in one inbox."
      tone="blue"
    />
    <div className="home-bento">
      <Reveal className="home-bento-row home-bento-primary" stagger={0.08}>
        <RevealChild className="home-tile home-ask-tile">
          <TileHeading
            badge={<Pill tone="purple">Pro</Pill>}
            description="A question in plain words, an answer from every account, and the exact emails it came from."
            title="Ask your mailbox"
          />
          <div aria-hidden className="home-stage home-ask-stage" inert>
            <PreviewAssistant
              conversation={focusConversation}
              showMentionTrigger={false}
            />
          </div>
        </RevealChild>
        <div className="home-bento-column">
          <RevealChild className="home-tile home-find-tile">
            <TileHeading
              description={
                <ResponsiveCopy
                  narrow="Plain words or precise filters for people, dates, labels, and attachments."
                  wide="Type plain words or precise filters for people, dates, labels, and attachments."
                />
              }
              title="Find it in seconds"
            />
            <ScaledPreview
              baseWidth={397}
              className="home-stage home-find-stage"
              initialScale={1}
            >
              <SearchPreview />
            </ScaledPreview>
          </RevealChild>
          <RevealChild className="home-tile home-reminder-tile">
            <TileHeading
              description="Snooze mail, or get nudged when nobody replies."
              title="Back when you need it"
            />
            <div aria-hidden className="home-stage home-reminder-stage" inert>
              <ReminderPreview />
            </div>
          </RevealChild>
        </div>
      </Reveal>
      <Reveal className="home-bento-row home-bento-small" stagger={0.05}>
        {smallGmailTiles.map((tile) => (
          <RevealChild className="home-tile home-tile-small" key={tile.title}>
            <h3>{tile.title}</h3>
            <p>{tile.description}</p>
          </RevealChild>
        ))}
      </Reveal>
      <Reveal className="home-bento-row home-bento-pair" stagger={0.08}>
        <RevealChild className="home-tile home-stage-tile">
          <TileHeading
            description="Snippets behind a slash, dictation, signatures, and sending at the right time."
            title="Write it once"
          />
          <div aria-hidden className="home-stage home-compose-stage" inert>
            <ComposePreview />
          </div>
        </RevealChild>
        <RevealChild className="home-tile home-stage-tile">
          <TileHeading
            description="Google and Outlook calendars. Add invitations straight from email."
            title="Your calendar, beside your mail"
          />
          <div aria-hidden className="home-stage home-calendar-stage" inert>
            <CalendarPreview />
          </div>
        </RevealChild>
      </Reveal>
      <Reveal className="home-tile home-assistant-strip">
        <div className="home-assistant-strip-heading">
          <h3>An assistant that works while you don&apos;t</h3>
          <p className="text-q-purple-fg">Included in Pro</p>
        </div>
        <FactList className="home-assistant-facts" facts={assistantFacts} />
      </Reveal>
    </div>
  </section>
);

const ManagedChapter = () => (
  <section
    aria-labelledby="home-managed-title"
    className="home-feature home-chapter"
    id="managed-mail"
  >
    <ChapterHeading
      description={
        <ResponsiveCopy
          narrow="Send from your product, and receive in shared inboxes your whole team can work from."
          wide="Two jobs, one setup. Send from your product, and receive in shared inboxes your whole team can work from."
        />
      }
      eyebrow="Managed mail"
      id="home-managed-title"
      title="Mail on your own domain, without running a mail server."
      tone="green"
    />
    <div className="home-bento home-managed-bento">
      <Reveal
        className="home-bento-row home-bento-pair home-send-row"
        stagger={0.08}
      >
        <RevealChild className="home-tile home-code-tile">
          <SendCodePreview />
        </RevealChild>
        <RevealChild className="home-tile home-delivery-tile">
          <DeliveryPreview />
        </RevealChild>
      </Reveal>
      <Reveal className="home-bento-row home-bento-pair" stagger={0.08}>
        <RevealChild className="home-tile home-list-tile">
          <div className="home-list-heading">
            <h3>Shared inboxes on your domain</h3>
            <p>
              <ResponsiveCopy
                narrow="support@, billing@, hello@. Hosted by us, answered by your team."
                wide="support@, billing@, hello@. Hosted by us, answered by your team, with access you grant per mailbox."
              />
            </p>
          </div>
          <div aria-hidden inert>
            <KeyValueListPreview
              rows={[
                { key: "support@acme.com", value: "6 members" },
                {
                  key: "billing@acme.com",
                  value: { narrow: "Finance", wide: "Finance division" },
                },
                { key: "hello@acme.com", value: "Everyone" },
              ]}
            />
          </div>
        </RevealChild>
        <RevealChild className="home-tile home-list-tile">
          <div className="home-list-heading">
            <h3>Set up mail on your domain</h3>
            <p>
              <ResponsiveCopy
                narrow="Copy the provided records to your DNS host."
                wide="Quieter shows you the records to add at your DNS host and checks when your domain is ready."
              />
            </p>
          </div>
          <div aria-hidden inert>
            <KeyValueListPreview
              mono
              rows={[
                { key: "MX acme.com", tone: "green", value: "Verified" },
                { key: "TXT SPF", tone: "green", value: "Verified" },
                { key: "CNAME DKIM", tone: "green", value: "Verified" },
              ]}
            />
          </div>
        </RevealChild>
      </Reveal>
      <FactList className="home-managed-facts" facts={managedFacts} />
    </div>
  </section>
);

const ApiChapter = () => (
  <section
    aria-labelledby="home-api-title"
    className="home-feature home-api"
    id="api"
  >
    <Reveal className="home-api-heading">
      <p className="home-eyebrow text-muted-fg">API and MCP</p>
      <h2 className="home-api-title" id="home-api-title">
        Connect your agents and send transactional email.
      </h2>
      <p className="home-api-description">
        Use account MCP for supported Gmail, managed mail, and account actions
        within your permissions. Provider connections and key management open in
        Quieter. Use the REST API for transactional sending and delivery
        receipts.
      </p>
      <p className="home-api-description flex flex-wrap gap-x-4 gap-y-2">
        <a className="underline" href="/openapi.json">
          REST API reference
        </a>
        <a
          className="underline"
          href="https://github.com/quieter-email/quieter/blob/main/docs/mcp.md"
        >
          MCP setup
        </a>
        <a
          className="underline"
          href="https://github.com/quieter-email/quieter/blob/main/packages/sdk/README.md"
        >
          SDK quickstart
        </a>
      </p>
    </Reveal>
    <Reveal className="home-bento-row home-bento-pair" stagger={0.08}>
      {apiCards.map((card) => (
        <RevealChild className="home-tile home-api-card" key={card.title}>
          <h3>{card.title}</h3>
          <code>{card.code}</code>
          <ul>
            {card.points.map((point, index) => (
              <li
                className={cn({
                  "home-wide": index === card.points.length - 1,
                })}
                key={point}
              >
                {point}
              </li>
            ))}
          </ul>
        </RevealChild>
      ))}
    </Reveal>
  </section>
);

const SmallThings = () => (
  <section
    aria-labelledby="home-details-title"
    className="home-feature home-details"
  >
    <Reveal className="home-details-heading">
      <h2 id="home-details-title">The small things, done right.</h2>
      <p>The details you notice on day thirty, not day one.</p>
    </Reveal>
    <Reveal className="home-details-list home-wide" stagger={0.05}>
      {smallThingsRows.map((row) => (
        <div className="home-details-row" key={row[0].title}>
          {row.map((fact) => (
            <RevealChild className="home-fact" key={fact.title}>
              <h3>{fact.title}</h3>
              <p>{fact.description}</p>
            </RevealChild>
          ))}
        </div>
      ))}
    </Reveal>
    <FactList
      className="home-details-list home-narrow"
      facts={smallThingsNarrow}
    />
  </section>
);

const Pricing = () => (
  <section
    aria-labelledby="home-pricing-title"
    className="home-feature home-pricing"
    id="pricing"
  >
    <Reveal className="home-pricing-heading">
      <h2 className="home-heading" id="home-pricing-title">
        Pricing
      </h2>
      <p>Start free. Paid plans include usage credits.</p>
    </Reveal>
    <Reveal className="home-pricing-plans" stagger={0.06}>
      {tiers.map((tier) => (
        <RevealChild
          className={cn("home-tile home-plan", {
            "home-plan-featured": tier.name === BILLING_PRODUCTS.pro.name,
          })}
          key={tier.name}
        >
          <div className="home-plan-heading">
            <div className="home-plan-name">
              <h3>{tier.name}</h3>
              {tier.name === BILLING_PRODUCTS.pro.name ? (
                <p className="text-q-purple-fg">All AI features</p>
              ) : null}
            </div>
            <p className="home-wide">{tier.tagline}</p>
          </div>
          <p className="home-plan-price">
            <span>${tier.price}</span>
            <span className="home-plan-period">/ month</span>
          </p>
          <ul className="home-plan-features">
            {tier.features.map((feature) => (
              <li key={feature}>{feature}</li>
            ))}
          </ul>
        </RevealChild>
      ))}
    </Reveal>
    <Reveal className="home-pricing-notes space-y-3">
      <p>
        Managed mail costs {sendingRate} per 1,000 recipients sent to or
        messages received. Incoming processing costs {inboundProcessingRate} per
        1,000 chunks of {SES_INBOUND_CHUNK_BYTES / 1024} KiB. Outgoing
        attachment data costs {attachmentRate} per GB.
      </p>
      <p>
        Managed mail and AI draw from the same monthly credits. Overage is off
        by default. Sending and paid AI pause when credits run out unless the
        billing owner enables overage and the account and team limits allow it.
      </p>
    </Reveal>
  </section>
);

const Closing = ({ outcome }: { outcome?: WaitlistOutcome }) => (
  <section className="home-closing">
    <div className="home-closing-card">
      <div aria-hidden className="home-shader home-shader-contrast">
        <HomeAtmosphericBackground />
      </div>
      <div className="home-closing-content">
        <Reveal as="h2" className="home-closing-heading" stagger={0.06}>
          <RevealChild as="span">Email can do more without</RevealChild>{" "}
          <RevealChild as="span">asking more from you.</RevealChild>
        </Reveal>
        <Reveal
          className="home-waitlist-wrap"
          delay={0.12}
          id="closing-waitlist"
        >
          <WaitlistForm
            className="home-waitlist"
            initialOutcome={outcome}
            source="closing"
          />
        </Reveal>
      </div>
    </div>
  </section>
);

export const HomeSections = ({
  closingOutcome,
}: {
  closingOutcome?: WaitlistOutcome;
}) => (
  <>
    <div className="home-features">
      <TwoWaysIn />
      <GmailChapter />
      <ManagedChapter />
      <ApiChapter />
      <SmallThings />
      <Pricing />
    </div>
    <Closing outcome={closingOutcome} />
  </>
);
