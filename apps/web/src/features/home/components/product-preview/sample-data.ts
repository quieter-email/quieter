import type { PillTone } from "@quieter/ui/pill";

export type PreviewLabel = "Clients" | "Finance" | "Product";

export const previewLabelTones = {
  Clients: "cyan",
  Finance: "green",
  Product: "purple",
} as const satisfies Record<PreviewLabel, PillTone>;

export type PreviewThread = {
  attachmentCount: number;
  date: string;
  email: string;
  id: string;
  important: boolean;
  label: PreviewLabel | null;
  messageCount: number;
  sender: string;
  subject: string;
  unread: boolean;
};

export const stripeThread = {
  attachmentCount: 1,
  date: "12:24 AM",
  email: "notifications@stripe.com",
  id: "stripe",
  important: true,
  label: "Finance",
  messageCount: 1,
  sender: "Stripe",
  subject: "April payout reconciliation",
  unread: true,
} satisfies PreviewThread;

export const previewThreads = [
  stripeThread,
  {
    attachmentCount: 1,
    date: "Nov 18",
    email: "notifications@github.com",
    id: "github",
    important: false,
    label: "Product",
    messageCount: 1,
    sender: "GitHub",
    subject: "[quieter] web / typecheck failed",
    unread: true,
  },
  {
    attachmentCount: 0,
    date: "Nov 18",
    email: "notifications@linear.app",
    id: "linear",
    important: false,
    label: "Product",
    messageCount: 1,
    sender: "Linear",
    subject: "Mentioned in QTR-312 Demo mode fixture coverage",
    unread: true,
  },
  {
    attachmentCount: 1,
    date: "Nov 18",
    email: "theo@figma.com",
    id: "theo",
    important: true,
    label: "Product",
    messageCount: 3,
    sender: "Theo Byte",
    subject: "Re: Onboarding checklist draft",
    unread: true,
  },
  {
    attachmentCount: 0,
    date: "Nov 17",
    email: "notifications@vercel.com",
    id: "vercel",
    important: false,
    label: "Product",
    messageCount: 1,
    sender: "Vercel",
    subject: "Preview deployment ready",
    unread: false,
  },
  {
    attachmentCount: 0,
    date: "Nov 17",
    email: "notifications@slack.com",
    id: "slack",
    important: false,
    label: null,
    messageCount: 1,
    sender: "Slack",
    subject: "New mentions in #product",
    unread: false,
  },
  {
    attachmentCount: 1,
    date: "Nov 16",
    email: "support@openai.com",
    id: "openai",
    important: true,
    label: "Finance",
    messageCount: 1,
    sender: "OpenAI",
    subject: "Weekly usage summary",
    unread: false,
  },
  {
    attachmentCount: 0,
    date: "Nov 16",
    email: "orders@shopify.com",
    id: "shopify",
    important: false,
    label: null,
    messageCount: 1,
    sender: "Shopify",
    subject: "Your test order shipped",
    unread: false,
  },
  {
    attachmentCount: 1,
    date: "Nov 15",
    email: "nova@airtable.com",
    id: "nova",
    important: false,
    label: "Clients",
    messageCount: 1,
    sender: "Nova Reed",
    subject: "Pilot account research export",
    unread: false,
  },
  {
    attachmentCount: 0,
    date: "Nov 14",
    email: "no-reply@dropbox.com",
    id: "dropbox",
    important: true,
    label: null,
    messageCount: 1,
    sender: "Dropbox",
    subject: "Q2 launch folder shared with you",
    unread: false,
  },
  {
    attachmentCount: 1,
    date: "Nov 14",
    email: "no-reply@zoom.us",
    id: "zoom",
    important: false,
    label: "Clients",
    messageCount: 1,
    sender: "Zoom",
    subject: "Call recording: Rabbit Hole Labs sync",
    unread: false,
  },
  {
    attachmentCount: 0,
    date: "Nov 13",
    email: "notifications@anthropic.com",
    id: "anthropic",
    important: false,
    label: null,
    messageCount: 1,
    sender: "Anthropic",
    subject: "Workspace security report",
    unread: false,
  },
] as const satisfies PreviewThread[];
