import type { InferClientInputs } from "@orpc/client";
import type { RouterClient } from "@orpc/server";

import type { AppRouter } from "../../orpc/src/routers/index";

type AppRouterInputs = InferClientInputs<RouterClient<AppRouter>>;

type OrpcProcedurePath = {
  [Namespace in keyof AppRouterInputs]: {
    [
      Procedure in keyof AppRouterInputs[Namespace] & string
    ]: `/${Namespace}/${Procedure}`;
  }[keyof AppRouterInputs[Namespace] & string];
}[keyof AppRouterInputs];

// Batch secondary JSON reads so a busy batch cannot delay the message body.
const BATCH_PROCEDURE_PATHS = [
  "/mail/getLabelOrganization",
  "/mail/listLabels",
  "/mail/listLabelSuggestions",
  "/mail/listVerificationCodes",
  "/mailAgent/list",
  "/mailAgent/threadResults",
  "/profilePictures/read",
  "/reminders/preferences",
] as const satisfies readonly OrpcProcedurePath[];

export const ORPC_BATCH_PATHS: ReadonlySet<string> = new Set(
  BATCH_PROCEDURE_PATHS
);
export const ORPC_BATCH_COUNT_HEADER = "x-quieter-orpc-batch-count";
export const ORPC_BATCH_ENDPOINT = "/__batch__";
export const ORPC_BATCH_MAX_SIZE = 10;
