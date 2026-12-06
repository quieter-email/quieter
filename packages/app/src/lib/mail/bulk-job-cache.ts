import { orpc } from "@quieter/app/lib/orpc";
import type { BulkMailJob } from "@quieter/mail/bulk-jobs";
import type { QueryClient } from "@tanstack/react-query";

export const syncBulkMailJobCache = (
  queryClient: QueryClient,
  job: BulkMailJob
) => {
  const listKey = orpc.mail.bulkJobs.list.queryOptions({
    input: { mailboxId: job.mailboxId },
  }).queryKey;
  queryClient.setQueryData<BulkMailJob[]>(listKey, (current = []) => {
    const previous = current.find(({ id }) => id === job.id);
    if (previous === undefined) {
      return [job, ...current];
    }
    return current.map((entry) => (entry.id === job.id ? job : entry));
  });
  const getKey = orpc.mail.bulkJobs.get.queryOptions({
    input: { jobId: job.id, mailboxId: job.mailboxId },
  }).queryKey;
  if (queryClient.getQueryData(getKey) !== undefined) {
    queryClient.setQueryData<BulkMailJob>(getKey, job);
  }
};
