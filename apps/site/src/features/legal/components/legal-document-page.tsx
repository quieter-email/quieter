import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const LegalDocumentPage = ({
  children,
  description,
  title,
  updatedOn = "2026-06-29",
}: {
  children: ReactNode;
  description: string;
  title: string;
  updatedOn?: string;
}) => (
  <div className="min-h-dvh text-fg">
    <div className="mx-auto max-w-3xl px-6 py-12">
      <header className="space-y-3 border-b border-border pb-8">
        <p className="text-body text-muted-fg">
          <Link
            className="rounded-sm underline underline-offset-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
            to="/home"
          >
            quieter
          </Link>
        </p>
        <h1 className="text-title-md font-medium">{title}</h1>
        <p className="text-body text-muted-fg">{description}</p>
        <p className="text-caption text-muted-fg">
          Last updated{" "}
          <time dateTime={updatedOn}>
            {new Intl.DateTimeFormat("en-US", {
              dateStyle: "long",
              timeZone: "UTC",
            }).format(new Date(updatedOn))}
          </time>
          .
        </p>
      </header>

      <article className="typeset typeset-docs mt-10 max-w-[37em]">
        {children}
      </article>
    </div>
  </div>
);
