import {
  initBrowserReporting,
  reactErrorHandlers,
} from "@quieter/app/lib/browser-error-reporting";
import { hydrateRoot } from "react-dom/client";

import { Documentation } from "./documentation";
import { findPage } from "./pages";

import "@quieter/app/styles.css";
import "@quieter/app/product-theme.css";
import "@quieter/ui/fonts-swap.css";

initBrowserReporting({ runtime: "docs" });
const root = document.querySelector("#root");
const page = findPage(window.location.pathname);
if (!root || !page) {
  throw new Error("Missing documentation page.");
}
hydrateRoot(root, <Documentation page={page} />, reactErrorHandlers);
