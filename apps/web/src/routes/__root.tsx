/// <reference types="vite/client" />

import { getDocumentHead } from "@quieter/app/lib/document-head";
import { createRootRoute } from "@tanstack/react-router";

import { RootComponent } from "#/components/root/root-component";
import { RootDocument } from "#/components/root/root-document";
import { RootErrorComponent } from "#/components/root/root-error-component";
import { RootNotFoundComponent } from "#/components/root/root-not-found-component";

import appCss from "../styles.css?url";

export const Route = createRootRoute({
  component: RootComponent,
  errorComponent: RootErrorComponent,
  head: () =>
    getDocumentHead(
      typeof appCss === "string" ? appCss : "",
      import.meta.env.DEV
    ),
  notFoundComponent: RootNotFoundComponent,
  shellComponent: RootDocument,
});
