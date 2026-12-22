import { PublicCatalog } from "@quieter/app/features/design-system/components/public-catalog";
import { UiShowcase } from "@quieter/app/features/design-system/components/ui-showcase";
import { resolveCatalogAnchor } from "@quieter/app/features/design-system/domain/showcase-catalog";
import { ColorModeProvider } from "@quieter/ui/color-mode";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Toaster } from "@quieter/ui/toaster";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  RouterProvider,
} from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";

import "./styles.css";

const CommandsLight = lazy(
  async () =>
    await import("./light-tiles").then(({ CommandsLight: Component }) => ({
      default: Component,
    }))
);
const HeadlineTile = lazy(
  async () =>
    await import("./light-tiles").then(({ HeadlineTile: Component }) => ({
      default: Component,
    }))
);
const LightFieldTile = lazy(
  async () =>
    await import("./light-tiles").then(({ LightFieldTile: Component }) => ({
      default: Component,
    }))
);

const rootRoute = createRootRoute();
const showcaseRoute = createRoute({
  // The catalog used to live here, so shared section links keep working.
  beforeLoad: ({ location }) => {
    const hash = resolveCatalogAnchor(location.hash);
    if (hash !== undefined) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router navigates on a thrown redirect.
      throw redirect({ hash, replace: true, to: "/components" });
    }
  },
  component: () => (
    <UiShowcase
      light={{
        commands: (
          <Suspense fallback={null}>
            <CommandsLight />
          </Suspense>
        ),
        headline: (
          <Suspense fallback={null}>
            <HeadlineTile />
          </Suspense>
        ),
        playground: (
          <Suspense fallback={null}>
            <LightFieldTile />
          </Suspense>
        ),
      }}
    />
  ),
  getParentRoute: () => rootRoute,
  path: "/",
});
const catalogRoute = createRoute({
  component: PublicCatalog,
  getParentRoute: () => rootRoute,
  path: "/components",
});
const router = createRouter({
  // The catalog scrolls its own container to the linked section.
  defaultHashScrollIntoView: false,
  routeTree: rootRoute.addChildren([showcaseRoute, catalogRoute]),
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
