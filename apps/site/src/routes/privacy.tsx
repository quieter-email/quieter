import { createFileRoute } from "@tanstack/react-router";

import { LegalDocumentPage } from "#/features/legal/components/legal-document-page";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
  head: () => ({
    links: [
      {
        href: "https://quieter.email/privacy",
        rel: "canonical",
      },
    ],
    meta: [
      { title: "Privacy Policy | quieter" },
      {
        content: "https://quieter.email/privacy",
        property: "og:url",
      },
    ],
  }),
});

function PrivacyPage() {
  return (
    <LegalDocumentPage
      description="How quieter collects, uses, and protects personal data."
      title="Privacy Policy"
      updatedOn="2026-12-22"
    >
      <p>
        quieter is an email client. This policy describes how we process
        personal data when you use the website, create an account, connect
        mailboxes, send or receive mail, use billing, or enable AI features.
      </p>

      <h2>Controller</h2>
      <p>
        Leander Timon Riefel
        <br />
        Cosimaplatz 5
        <br />
        Berlin, Germany
        <br />
        <a
          className="underline hover:text-fg"
          href="mailto:legal@quieter.email"
        >
          legal@quieter.email
        </a>
      </p>

      <h2>Data we process</h2>
      <ul>
        <li>
          Account data such as your name, email address, and authentication
          identifiers.
        </li>
        <li>
          Organization and membership data needed for teams, mailbox placement,
          and access control.
        </li>
        <li>
          Mailbox content, attachments, headers, labels, recipients, drafts, and
          sync metadata required to provide inbox, compose, search, sending,
          receiving, and mailbox management.
        </li>
        <li>
          Authorization credentials and account metadata for apps you choose to
          connect, along with records retrieved or written when you use a
          supported integration.
        </li>
        <li>Billing and subscription data when you purchase a paid plan.</li>
        <li>
          Waitlist submissions when you ask to be contacted about access or
          product availability.
        </li>
        <li>
          AI prompts, outputs, and usage metadata for chat and enabled mailbox
          automation. If you enable automatic memory learning, recent mail and
          later activity may be processed to learn preferences and writing
          style. You can turn learning off in Settings.
        </li>
        <li>
          Error and reliability reports in production to keep the service secure
          and stable. This monitoring is not consent-gated.
        </li>
        <li>
          Browser-local mailbox data such as labels, message lists, message text
          and HTML, and calendar entries. The browser also saves in-progress
          drafts and attached files to help recover unsaved edits. Queued
          assistant messages and unsent prompts can remain in the current
          browser tab so a reload can recover them.
        </li>
        <li>
          Performance metrics and limited product analytics only when you
          consent to measurement cookies.
        </li>
      </ul>

      <h2>Processors and integrations</h2>
      <ul>
        <li>Google for identity sign-in and Gmail mailbox authorization.</li>
        <li>
          Polar for checkout, subscriptions, billing portal access, and usage
          metering.
        </li>
        <li>OpenRouter and selected model providers for AI features.</li>
        <li>PostHog for product analytics only after measurement consent.</li>
        <li>Sentry for error and reliability monitoring in production.</li>
        <li>
          Hosting, database, mail delivery, and object storage providers used to
          run quieter.
        </li>
        <li>
          logo.dev for sender logo images where a sender domain logo is
          requested.
        </li>
      </ul>

      <h2>AI data retention</h2>
      <p>
        AI features send the information needed for each request to OpenRouter
        and the selected AI provider. This can include mail, attachments, chat
        history, connected app data and voice recordings. We do not allow
        providers to use this content for model training or general logging.
      </p>
      <p>
        By default, providers may temporarily keep inputs and replies to detect,
        investigate and prevent abuse. Retention periods vary by provider. For
        example, Anthropic generally keeps this content for 30 days for certain
        models and may keep it longer for safety investigations or legal
        reasons.
      </p>
      <p>
        Turn off Allow safety retention in Settings under AI and memories to
        limit future AI requests from your account to providers with zero data
        retention. This limits the available models and may restrict some AI
        features. It does not delete past requests or change how quieter stores
        your mail, chats, memories or billing records.
      </p>

      <h2>Google API data</h2>
      <p>
        quieter connects to Google when you sign in with Google or connect a
        Gmail mailbox. Through Google APIs we access the mailbox content needed
        for the features you use: messages, threads, attachments, labels,
        drafts, send and settings data, plus your basic Google profile and email
        address. If you enable the calendar connector, we access the calendar
        events you authorize.
      </p>
      <p>
        We use Google user data only to provide and secure the features you
        request, such as syncing, reading, searching, composing, sending, and
        labeling mail, extracting verification codes, and AI features. We do not
        sell Google user data, use it for advertising, or use it to train
        generalized AI models. Automatic verification-code extraction processes
        recent incoming messages through the processors listed above when
        enabled for a mailbox. Automatic labeling also depends on the mailbox
        setting. Quieter stores copies of synchronized Gmail data on its
        servers, including message bodies and metadata used to display the inbox
        and power search.
      </p>
      <p>
        Gmail credentials are encrypted at rest. In Quieter, the user who
        connected the Gmail account has access to that mailbox. We retain Google
        data as described under retention. You can disconnect a mailbox at any
        time, which stops future access, and you can revoke Google access for
        quieter from your{" "}
        <a
          className="underline hover:text-fg"
          href="https://myaccount.google.com/permissions"
        >
          Google Account permissions
        </a>
        . You can request deletion of your Google data by deleting your account
        or contacting{" "}
        <a
          className="underline hover:text-fg"
          href="mailto:legal@quieter.email"
        >
          legal@quieter.email
        </a>
        .
      </p>
      <p>
        The use and transfer to any other app of information received from
        Google APIs by quieter will adhere to the{" "}
        <a
          className="underline hover:text-fg"
          href="https://developers.google.com/terms/api-services-user-data-policy"
        >
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Connected apps</h2>
      <p>
        You can connect supported accounts such as Linear, Notion, ClickUp,
        Todoist, OneDrive, and Outlook Calendar. Quieter stores credentials
        encrypted and uses the permissions you grant to retrieve records or
        perform the supported actions you request or configure. You can remove a
        connection in Settings and review authorization in the connected
        service.
      </p>

      <h2>Why we process data</h2>
      <ul>
        <li>To provide and secure the service you request.</li>
        <li>To operate organizations, mailbox access, billing, and support.</li>
        <li>To comply with legal obligations and prevent abuse.</li>
        <li>
          To measure product usage and performance only when you consent to
          measurement.
        </li>
      </ul>

      <h2>Your rights</h2>
      <p>
        Depending on your location, you may have rights to access, correct,
        delete, or restrict processing of your personal data. Contact us at{" "}
        <a
          className="underline hover:text-fg"
          href="mailto:legal@quieter.email"
        >
          legal@quieter.email
        </a>{" "}
        to exercise these rights.
      </p>

      <h2>Retention</h2>
      <p>
        We retain account and mailbox data while your account is active and as
        needed to provide the service, comply with law, prevent abuse, and
        resolve disputes. In mailboxes hosted by quieter, we permanently delete
        messages thirty days after they move to Trash or Spam. We store
        extracted verification codes in encrypted form with your mailbox. We
        hide these codes after their estimated expiry time and keep the
        encrypted values. We remove processing records without a saved code
        after thirty days. Disabling a mailbox or deleting account data may not
        immediately remove backups, logs, invoices, or records we must keep for
        legal, security, or accounting reasons. Cached mailbox and calendar data
        can remain in the browser’s IndexedDB storage for up to 30 days. Quieter
        attempts to remove cached data and locally saved drafts for your session
        at sign-out or account deletion. If the browser prevents cleanup,
        Quieter tells you so you can clear the site’s data on that device.
      </p>

      <h2>International transfers</h2>
      <p>
        quieter is operated from Germany, but some processors may store or
        process data outside Germany or the European Union. Where required, we
        rely on appropriate safeguards offered by those processors.
      </p>
    </LegalDocumentPage>
  );
}
