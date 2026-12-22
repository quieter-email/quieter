import { lazy } from "@orpc/server";

export const appRouter = {
  accountPreferences: lazy(
    async () =>
      await import("./account-preferences").then(
        ({ accountPreferencesRouter }) => ({
          default: accountPreferencesRouter,
        })
      )
  ),
  agentInboxes: lazy(
    async () =>
      await import("./agent-inboxes").then(({ agentInboxesRouter }) => ({
        default: agentInboxesRouter,
      }))
  ),
  ai: lazy(
    async () =>
      await import("./ai").then(({ aiRouter }) => ({ default: aiRouter }))
  ),
  billing: lazy(
    async () =>
      await import("./billing").then(({ billingRouter }) => ({
        default: billingRouter,
      }))
  ),
  calendar: lazy(
    async () =>
      await import("./calendar").then(({ calendarRouter }) => ({
        default: calendarRouter,
      }))
  ),
  chat: lazy(
    async () =>
      await import("./chat").then(({ chatRouter }) => ({ default: chatRouter }))
  ),
  connectors: lazy(
    async () =>
      await import("./connectors").then(({ connectorsRouter }) => ({
        default: connectorsRouter,
      }))
  ),
  correspondentHistory: lazy(
    async () =>
      await import("./correspondent-history").then(
        ({ correspondentHistoryRouter }) => ({
          default: correspondentHistoryRouter,
        })
      )
  ),
  mail: lazy(
    async () =>
      await import("./mail").then(({ mailRouter }) => ({ default: mailRouter }))
  ),
  mailAgent: lazy(
    async () =>
      await import("./mail-agent").then(({ mailAgentRouter }) => ({
        default: mailAgentRouter,
      }))
  ),
  mailDomains: lazy(
    async () =>
      await import("./mail-domains").then(({ mailDomainsRouter }) => ({
        default: mailDomainsRouter,
      }))
  ),
  mailSnippets: lazy(
    async () =>
      await import("./mail-snippets").then(({ mailSnippetsRouter }) => ({
        default: mailSnippetsRouter,
      }))
  ),
  onboarding: lazy(
    async () =>
      await import("./onboarding").then(({ onboardingRouter }) => ({
        default: onboardingRouter,
      }))
  ),
  operations: lazy(
    async () =>
      await import("./operations").then(({ operationsRouter }) => ({
        default: operationsRouter,
      }))
  ),
  organization: lazy(
    async () =>
      await import("./organization").then(({ organizationRouter }) => ({
        default: organizationRouter,
      }))
  ),
  organizationMailUsage: lazy(
    async () =>
      await import("./organization-mail-usage").then(
        ({ organizationMailUsageRouter }) => ({
          default: organizationMailUsageRouter,
        })
      )
  ),
  profilePictures: lazy(
    async () =>
      await import("./profile-pictures").then(({ profilePicturesRouter }) => ({
        default: profilePicturesRouter,
      }))
  ),
  reminders: lazy(
    async () =>
      await import("./reminders").then(({ remindersRouter }) => ({
        default: remindersRouter,
      }))
  ),
  scheduledSends: lazy(
    async () =>
      await import("./scheduled-sends").then(({ scheduledSendsRouter }) => ({
        default: scheduledSendsRouter,
      }))
  ),
  search: lazy(
    async () =>
      await import("./search").then(({ searchRouter }) => ({
        default: searchRouter,
      }))
  ),
  session: lazy(
    async () =>
      await import("./session").then(({ sessionRouter }) => ({
        default: sessionRouter,
      }))
  ),
};

export type AppRouter = typeof appRouter;
