import { showMailActionUndo } from "@quieter/app/features/mailbox/components/mail-action-undo";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type SenderRule = RouterOutputs["mail"]["listSenderRules"]["rules"][number];
type NewRule = Omit<SenderRule, "id">;

export const useSenderRules = (mailboxId: string, enabled = true) => {
  const client = useQueryClient();
  const options = orpc.mail.listSenderRules.queryOptions({
    input: { mailboxId },
  });
  const list = useQuery({ ...options, enabled });
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: options.queryKey });
  };
  const mutation = useMutation({
    mutationFn: async (change: SenderRule | NewRule) => {
      if ("id" in change) {
        const rule = await rpc.mail.deleteSenderRule({
          ...change,
          mailboxId,
        });
        return { kind: "removed", rule } as const;
      }
      const { created, rule } = await rpc.mail.createSenderRule({
        ...change,
        mailboxId,
      });
      return { kind: created ? "created" : "existing", rule } as const;
    },
    mutationKey: ["sender-rule", mailboxId],
    onError: (error) => {
      toastError(error, { boundary: "sender-rule" });
    },
    onSettled: refresh,
    onSuccess: ({ kind, rule }) => {
      const { action, sender } = rule;
      const folder = action === "spam" ? "Spam" : "Trash";
      if (kind === "existing") {
        toast.info(`New mail from ${sender} already goes to ${folder}.`);
        return;
      }
      if (kind === "removed") {
        toast.success(`Removed the ${folder} rule for ${sender}.`);
        return;
      }
      showMailActionUndo(`New mail from ${sender} will go to ${folder}.`, {
        mailboxId,
        restore: async () => {
          try {
            await rpc.mail.deleteSenderRule({ ...rule, mailboxId });
            return { restored: 1, skipped: 0 };
          } finally {
            await refresh();
          }
        },
      });
    },
  });
  return { list, mutation };
};
