import type { ChatModel } from "@quieter/ai/chat-models";
import type { ConnectorProvider } from "@quieter/orpc/connectors/contracts";
import type { CommandMenuItem } from "@quieter/ui/command-menu";

import { getChatModelItems } from "./chat-model-options";
import type { ChatModelItem } from "./chat-model-options";

type ChatSlashCommand = {
  from: number;
  to: number;
  kind: "commands" | "model" | "snippet";
  query: string;
};

type ChatSlashItem =
  | ChatModelItem
  | (Omit<CommandMenuItem, "icon"> &
      (
        | { kind: "search"; command: "model" | "snippet" }
        | { kind: "snippet" | "memory"; text: string }
        | { kind: "connector"; provider: ConnectorProvider; text: string }
      ));

const commands: ChatSlashItem[] = [
  {
    command: "model",
    description: "/model",
    group: "Commands",
    id: "search-model",
    kind: "search",
    label: "Choose model",
  },
  {
    command: "snippet",
    description: "/snippet",
    group: "Commands",
    id: "search-snippet",
    kind: "search",
    label: "Insert snippet",
  },
  {
    description: "/remember",
    group: "Commands",
    id: "remember-memory",
    kind: "memory",
    label: "Remember something",
    text: "/remember ",
  },
  {
    description: "/forget",
    group: "Commands",
    id: "forget-memory",
    kind: "memory",
    label: "Forget a memory",
    text: "/forget ",
  },
];

export const getChatSlashCommand = (
  value: string,
  selectionStart: number,
  selectionEnd: number
): ChatSlashCommand | null => {
  if (selectionStart !== selectionEnd) {
    return null;
  }
  const beforeCaret = value.slice(0, selectionStart);
  const lineStart = beforeCaret.lastIndexOf("\n") + 1;
  const query = /(?:^|[ \t])\/(?<query>[^/\n]*)$/u.exec(
    beforeCaret.slice(lineStart)
  )?.groups?.query;
  if (query === undefined) {
    return null;
  }
  const named = /^(?<kind>model|snippet)(?:[ \t]+(?<search>.*))?$/iu.exec(
    query
  )?.groups;
  const kind = named?.kind?.toLowerCase();
  return {
    from: selectionStart - query.length - 1,
    kind: kind === "model" || kind === "snippet" ? kind : "commands",
    query: named === undefined ? query : (named.search ?? ""),
    to: selectionStart,
  };
};

export const getChatSlashItems = (
  command: ChatSlashCommand,
  availableModels: readonly ChatModel[],
  snippets: readonly { bodyText: string; id: string; name: string }[],
  connectors: readonly {
    displayName: string;
    provider: ConnectorProvider;
  }[] = []
): ChatSlashItem[] => {
  if (command.kind === "model") {
    return getChatModelItems(command.query, availableModels);
  }
  const search = command.query.toLocaleLowerCase().replaceAll(/\s+/gu, "");
  const matchingSnippets: ChatSlashItem[] = snippets
    .filter((snippet) =>
      snippet.name.toLocaleLowerCase().replaceAll(/\s+/gu, "").includes(search)
    )
    .map((snippet) => ({
      description: snippet.bodyText,
      group: "Snippets",
      id: `snippet-${snippet.id}`,
      kind: "snippet",
      label: snippet.name,
      text: snippet.bodyText.replaceAll(/\r\n?/gu, "\n"),
    }));
  return command.kind === "snippet"
    ? matchingSnippets
    : [
        ...connectors
          .filter(({ displayName }) =>
            displayName
              .toLocaleLowerCase()
              .replaceAll(/\s+/gu, "")
              .includes(search)
          )
          .map(({ displayName, provider }) => ({
            group: "Connectors",
            id: `connector-${provider}`,
            kind: "connector" as const,
            label: displayName,
            provider,
            text: `[[connector:${provider}]]`,
          })),
        ...commands.filter((item) =>
          `${item.label} ${item.description ?? ""}`
            .toLocaleLowerCase()
            .replaceAll(/\s+/gu, "")
            .includes(search)
        ),
        ...matchingSnippets,
      ];
};
