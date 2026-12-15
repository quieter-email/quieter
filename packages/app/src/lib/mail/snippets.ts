import { ORPCError } from "@orpc/client";
import { orpc } from "@quieter/app/lib/orpc";
import { isManagedSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import type { RouterInputs } from "@quieter/orpc";

type Input = RouterInputs["mailSnippets"];

const saveDemoSnippet = async (input: Input["create"] | Input["update"]) => {
  const [
    { readManagedDemoState, writeManagedDemoState },
    { sanitizeSnippetHtml },
  ] = await Promise.all([
    import("../managed-mail/demo-managed-mail"),
    import("@quieter/mail/compose/snippet-html"),
  ]);
  const state = readManagedDemoState();
  const current = state.snippets ?? [];
  const previous =
    "id" in input ? current.find((snippet) => snippet.id === input.id) : null;
  if (previous === undefined) {
    throw new ORPCError("NOT_FOUND", { message: "Snippet not found." });
  }
  const now = new Date();
  const snippet = {
    ...input,
    bodyHtml: input.bodyHtml ? sanitizeSnippetHtml(input.bodyHtml) : null,
    createdAt: previous?.createdAt ?? now,
    id: previous?.id ?? crypto.randomUUID(),
    updatedAt: now,
  };
  writeManagedDemoState({
    ...state,
    snippets: [snippet, ...current.filter((entry) => entry.id !== snippet.id)],
  });
  return snippet;
};

export const snippetOptions = (mailboxId: string) => {
  const demo = isManagedSandboxMailboxId(mailboxId);
  const list = orpc.mailSnippets.list.queryOptions({ input: { mailboxId } });
  return {
    create: orpc.mailSnippets.create.mutationOptions(
      demo ? { mutationFn: saveDemoSnippet } : {}
    ),
    delete: orpc.mailSnippets.delete.mutationOptions(
      demo
        ? {
            mutationFn: async ({ id }) => {
              const { readManagedDemoState, writeManagedDemoState } =
                await import("../managed-mail/demo-managed-mail");
              const state = readManagedDemoState();
              writeManagedDemoState({
                ...state,
                snippets: state.snippets?.filter((entry) => entry.id !== id),
              });
              return { id };
            },
          }
        : {}
    ),
    list: demo
      ? {
          ...list,
          queryFn: async () => {
            const { readManagedDemoState } =
              await import("../managed-mail/demo-managed-mail");
            return { snippets: readManagedDemoState().snippets ?? [] };
          },
        }
      : list,
    update: orpc.mailSnippets.update.mutationOptions(
      demo ? { mutationFn: saveDemoSnippet } : {}
    ),
  };
};
