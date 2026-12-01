import { TERMS_VERSION } from "@quieter/env/public";
import { createFileRoute } from "@tanstack/react-router";

import { LegalDocumentPage } from "#/features/legal/components/legal-document-page";

export const Route = createFileRoute("/terms")({
  component: TermsPage,
  head: () => ({
    links: [
      {
        href: "https://quieter.email/terms",
        rel: "canonical",
      },
    ],
    meta: [
      { title: "Terms of Service | quieter" },
      {
        content: "https://quieter.email/terms",
        property: "og:url",
      },
    ],
  }),
});

function TermsPage() {
  return (
    <LegalDocumentPage
      description="Terms governing your use of the quieter email service."
      title="Terms of Service"
      updatedOn={TERMS_VERSION}
    >
      <p>
        By creating a quieter account, you agree to these Terms of Service and
        our Privacy Policy. If you do not agree, do not use the service.
      </p>

      <h2>The service</h2>
      <p>
        quieter provides email client functionality for Gmail and managed
        mailboxes, including inbox management, compose, search, team features,
        and optional AI-assisted chat and Gmail labeling.
      </p>

      <h2>Your responsibilities</h2>
      <ul>
        <li>
          Provide accurate account information and keep your credentials secure.
        </li>
        <li>Use the service lawfully and respect the rights of others.</li>
        <li>
          Ensure you have authority to connect mailboxes and send messages
          through them.
        </li>
      </ul>

      <h2>Availability and changes</h2>
      <p>
        We may update the service and these terms. Material changes will be
        communicated through the product or by email where appropriate.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms:{" "}
        <a
          className="underline hover:text-fg"
          href="mailto:legal@quieter.email"
        >
          legal@quieter.email
        </a>
      </p>
    </LegalDocumentPage>
  );
}
