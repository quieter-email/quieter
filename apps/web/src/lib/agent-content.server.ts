import {
  ACCOUNT_API_PATH,
  AGENT_INBOXES_API_PATH,
  API_COMPATIBILITY_DATE,
  API_VERSION_HEADER,
  MCP_API_PATH,
  MESSAGES_API_PATH,
  OPEN_TRACKING_PATH_PREFIX,
  SEND_API_PATH,
  SUPPRESSIONS_API_PATH,
} from "@quieter/mail/public-api";

// Machine-readable descriptions of the public marketing surface. Copy mirrors
// the landing page and legal documents so agents read the same story humans do.

const siteUrl = "https://quieter.email";

export const buildLlmsTxt = () => `# quieter

> quieter is an email client that brings your Gmail, your team's shared
> mailboxes on your own domain, and transactional sending over an API into one
> calm place, with optional AI drafts and context inside a single mailbox.

quieter connects to the mailbox people already use instead of replacing it.
Shared addresses such as support@, billing@ and press@ live on your own domain
with roles, product email sends from verified domains over an API, and AI
stays opt-in per person.

## When to use quieter

Use quieter when someone wants to manage Gmail together with shared team
addresses on their own domain, send transactional product mail from verified
domains through an API with delivery tracking, or draft replies with AI
context inside one mailbox. Do not use quieter for unsolicited bulk marketing
mail; suppressed recipients and domain verification are enforced.

## Surfaces

- Landing page: ${siteUrl}/home
- REST API: ${siteUrl}/openapi.json describes transactional mail, agent inboxes
  and signed-in account reads. Use a team API key for sending, delivery status,
  and suppressions at ${SEND_API_PATH}, ${MESSAGES_API_PATH}/{messageId},
  and ${SUPPRESSIONS_API_PATH}. Account reads under ${ACCOUNT_API_PATH}
  use a current Quieter session. Send ${API_VERSION_HEADER} set to
  ${API_COMPATIBILITY_DATE} when calling API operations.
- MCP server: ${siteUrl}${MCP_API_PATH} over Streamable HTTP. Connect
  with Quieter OAuth. Request \`quieter:mail\` for Gmail and managed mailboxes
  or register and request \`quieter:account\` for broader account access,
  including transactional mail, teams, calendar, settings, and billing.
  Users can change those permissions in Settings under Connected apps.
  Full account access includes future permissions and mailboxes.
  Start with \`quieter_find_actions\`
  for available actions and their input schemas. The resource
  \`quieter://guide/workflows\` covers mail links and approvals.
- Transactional MCP automation can use a team API key on the same endpoint
  with "Authorization: Bearer YOUR_API_KEY" and ${API_VERSION_HEADER}
  ${API_COMPATIBILITY_DATE}. Existing \`send_email\` calls work with that
  credential. Delivery lookup and suppression listing are also available.
- Agent inboxes use a dedicated agent key on ${MCP_API_PATH} or
  ${AGENT_INBOXES_API_PATH}. Send "Authorization: Bearer YOUR_AGENT_KEY"
  and ${API_VERSION_HEADER} ${API_COMPATIBILITY_DATE}. Start with
  \`agent_inboxes_list\` on MCP or POST ${AGENT_INBOXES_API_PATH}/list
  with an empty JSON object. The key can only access its own inboxes.
- MCP setup and permissions: https://github.com/quieter-email/quieter/blob/main/docs/mcp.md
- Sitemap of public pages: ${siteUrl}/sitemap.xml

## API versioning and deprecation policy

quieter versions this API with a compatibility date. Send ${API_VERSION_HEADER}
set to ${API_COMPATIBILITY_DATE}. The date changes only when a breaking change
replaces the current behavior. Requests without that exact date are rejected.
There is no path prefix and no older date to fall back to. Responses repeat
the date in ${API_VERSION_HEADER}.

Open tracking at ${OPEN_TRACKING_PATH_PREFIX}/{token} is not versioned. Mail
clients that load the tracking pixel cannot send a custom header.

The web application itself requires an account during private preview;
public pages and the machine surfaces above stay available regardless.

## Pricing

- Managed ($15/month): managed mail for your team with a shared monthly usage balance.
- Pro ($25/month): managed mail and AI for every team member with a larger shared balance.

## Contact

Support: support@quieter.email - Legal: legal@quieter.email
About: ${siteUrl}/about - Contact page: ${siteUrl}/contact

## Legal

- Privacy: ${siteUrl}/privacy
- Terms: ${siteUrl}/terms
- Cookies: ${siteUrl}/cookies
- Imprint: ${siteUrl}/imprint
`;

export const buildSitemapXml = () => {
  const publicPaths = [
    "/home",
    "/about",
    "/contact",
    "/privacy",
    "/terms",
    "/cookies",
    "/imprint",
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${publicPaths
  .map((path) => `  <url><loc>${siteUrl}${path}</loc></url>`)
  .join("\n")}
</urlset>
`;
};
