import { ClientOnly, createFileRoute, notFound } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// Development only: production builds drop the import and answer with a 404.
const ShaderStudio = import.meta.env.DEV
  ? lazy(async () => {
      const module = await import("#/features/shader-studio/shader-studio");
      return { default: module.ShaderStudio };
    })
  : () => null;

// oxlint-disable-next-line eslint/sort-keys -- Router infers route types in this order.
export const Route = createFileRoute("/shader-studio")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      // oxlint-disable-next-line typescript/only-throw-error -- Router handles notFound.
      throw notFound();
    }
  },
  component: () => (
    <ClientOnly>
      <Suspense fallback={null}>
        <ShaderStudio />
      </Suspense>
    </ClientOnly>
  ),
  head: () => ({ meta: [{ title: "Shader studio | quieter" }] }),
});
