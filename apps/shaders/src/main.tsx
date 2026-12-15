import { ColorModeProvider } from "@quieter/ui/color-mode";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Toaster } from "@quieter/ui/toaster";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";

import { ShaderStudio } from "./shader-studio";

import "./studio.css";

// The landing page preview renders router links.
const rootRoute = createRootRoute();
const studioRoute = createRoute({
  component: ShaderStudio,
  getParentRoute: () => rootRoute,
  path: "/",
});
const router = createRouter({
  routeTree: rootRoute.addChildren([studioRoute]),
});
const root = document.querySelector("#root");
if (root === null) {
  throw new Error("Missing studio root element.");
}

createRoot(root).render(
  <ColorModeProvider forcedTheme="dark">
    <FocusIndicators />
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
      <Toaster />
    </MotionConfig>
  </ColorModeProvider>
);
