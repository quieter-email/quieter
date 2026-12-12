import { DesignSystemShowcase } from "@quieter/app/features/design-system/components/design-system-showcase";
import { ColorModeProvider } from "@quieter/ui/color-mode";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Toaster } from "@quieter/ui/toaster";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";

import "@quieter/app/styles.css";
import "@quieter/app/product-radius.css";
import "@quieter/ui/fonts-swap.css";

const rootRoute = createRootRoute();
const catalogRoute = createRoute({
  component: () => <DesignSystemShowcase publicCatalog />,
  getParentRoute: () => rootRoute,
  path: "/",
});
const router = createRouter({
  routeTree: rootRoute.addChildren([catalogRoute]),
});
const queryClient = new QueryClient();
const root = document.querySelector("#root");
if (root === null) {
  throw new Error("Missing catalog root element.");
}

createRoot(root).render(
  <ColorModeProvider initialColorMode="system">
    <FocusIndicators />
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster />
      </QueryClientProvider>
    </MotionConfig>
  </ColorModeProvider>
);
