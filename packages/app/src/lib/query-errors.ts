import { MutationCache, QueryCache } from "@tanstack/react-query";

import { reportActionError } from "./error-toast";
import { queryOperation } from "./query-operations";

export const createReportedQueryCaches = ({
  onError,
}: Pick<QueryCache["config"], "onError"> = {}) => ({
  mutationCache: new MutationCache({
    onError(error, _variables, _context, mutation) {
      reportActionError(error, {
        boundary: "mutation",
        operation: queryOperation(mutation.options.mutationKey),
      });
    },
  }),
  queryCache: new QueryCache({
    onError(error, query) {
      onError?.(error, query);
      reportActionError(error, {
        boundary: "query",
        operation: queryOperation(query.queryKey),
      });
    },
  }),
});
