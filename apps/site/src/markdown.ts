import { homeMarkdown } from "@quieter/app/lib/public-home-markdown";

const siteUrl = "https://quieter.email";

const privacyMarkdown = `# Privacy Policy

quieter is an email client. This policy describes how personal data is
processed when using the website, creating an account, connecting mailboxes,
sending or receiving mail, using billing, or enabling AI features.

Controller: Leander Timon Riefel, Cosimaplatz 5, Berlin, Germany,
legal@quieter.email.

AI providers may retain inputs and replies to prevent abuse. Turn off Allow
safety retention in Settings under AI and memories to limit future requests
to providers with zero data retention. We do not allow model training or
general logging of this content.

Full policy: ${siteUrl}/privacy
`;

const termsMarkdown = `# Terms of Service

By creating a quieter account, you agree to the Terms of Service and the
Privacy Policy. quieter provides email client functionality for Gmail and
managed mailboxes, including inbox management, compose, search, team features,
and optional AI-assisted chat and Gmail labeling.

Full terms: ${siteUrl}/terms
`;

const cookiesMarkdown = `# Cookie Policy

Cookies and similar storage operate quieter, remember preferences, and only
with consent measure product usage. Strictly necessary storage covers
authentication sessions, consent preferences, and preview site access.

Full policy: ${siteUrl}/cookies
`;

const imprintMarkdown = `# Imprint

Service provider: Leander Timon Riefel, Cosimaplatz 5, Berlin, Germany.

Contact: support@quieter.email (support), legal@quieter.email (legal).

Social: https://x.com/leanderriefel, https://github.com/leanderriefel
`;

export const publicMarkdownByPath = new Map([
  ["/home", homeMarkdown],
  ["/cookies", cookiesMarkdown],
  ["/imprint", imprintMarkdown],
  ["/privacy", privacyMarkdown],
  ["/terms", termsMarkdown],
]);
