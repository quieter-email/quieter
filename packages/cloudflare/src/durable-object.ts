import { instrumentDurableObjectWithSentry } from "@sentry/cloudflare";
import type { DurableObject } from "cloudflare:workers";

import { sentryOptions } from "./worker-runtime";

export const withDurableObjectReporting = <
  ObjectClass extends new (
    state: DurableObjectState,
    env: Env
  ) => DurableObject<Env>,
>(
  durableObject: Cloudflare.GlobalProps["durableNamespaces"],
  implementation: ObjectClass
) =>
  instrumentDurableObjectWithSentry(
    (env) => ({
      ...sentryOptions(env),
      initialScope: {
        tags: { durableObject, runtime: "cloudflare-durable-object" },
      },
    }),
    implementation
  );
