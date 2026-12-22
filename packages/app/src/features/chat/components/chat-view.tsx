"use client";

import { useChat } from "@ai-sdk/react";
import {
  modifyMailBatchResultSchema,
  modifyMailResultSchema,
} from "@quieter/ai/chat-agent";
import {
  CHAT_PROMPT_MAX_LENGTH,
  chatReplySnapshotSchema,
} from "@quieter/ai/chat-context";
import type { ChatModel } from "@quieter/ai/chat-models";
import {
  bulkMailChatReceiptSchema,
  resolveLinearToolReview,
  resolveMailMutationReview,
  resolveConnectorWriteReview,
  foregroundSnapshotSchema,
  isForegroundClientToolName,
  openPanelInputSchema,
  openPanelOutputSchema,
  quieterActionErrorSchema,
  quieterChangeReceiptSchema,
  isCalendarWriteToolName,
  calendarWriteInputSchemas,
  resolveCalendarWriteReview,
  resolveQuieterActionReview,
  saveComposeDraftInputSchema,
  saveComposeDraftOutputSchema,
  sendMailInputSchema,
  sendMailOutputSchema,
} from "@quieter/ai/chat-tools";
import type { ForegroundSnapshot } from "@quieter/ai/chat-tools";
import { toCanonicalTranscript } from "@quieter/ai/chat-transcript";
import { showHeldSendToast } from "@quieter/app/features/compose/components/held-send-toast";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { authClient } from "@quieter/app/lib/auth";
import { applyCalendarMutationReceipt } from "@quieter/app/lib/calendar-cache-lifecycle";
import {
  chatQueryOptions,
  getChatQueryKey,
  getChatsQueryKey,
  olderChatQueryOptions,
} from "@quieter/app/lib/chat-query";
import { CONNECTORS_QUERY_KEY } from "@quieter/app/lib/connectors-query";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  getMessagesQueryKey,
  refreshCachedMailboxQueries,
} from "@quieter/app/lib/mail/inbox-query/index";
import {
  getMailboxThreadQueriesKey,
  getThreadQueryKey,
} from "@quieter/app/lib/mail/thread-query-keys";
import { getMailboxesQueryKey } from "@quieter/app/lib/mailboxes-query";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { inboxRouteApi } from "@quieter/app/lib/route-apis";
import { useDictation } from "@quieter/app/lib/use-dictation";
import { appFetch, getApiUrl } from "@quieter/app/runtime";
import { calendarMutationResultSchema } from "@quieter/calendar";
import { reminderSchema } from "@quieter/mail/reminders";
import { decodeChatStreamError } from "@quieter/orpc/chat-errors";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import type { TokenFieldHandle } from "@quieter/ui/token-field";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useCreateStore, useSelector } from "@tanstack/react-store";
import { DefaultChatTransport, isToolUIPart } from "ai";
import type { UIMessage } from "ai";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { getSelectedChatModel } from "../domain/chat-model-options";
import type { ChatModelCatalog } from "../domain/chat-model-options";
import { emptyChatQueue, updateChatQueue } from "../domain/chat-queue";
import type {
  ChatQueues,
  ChatQueueStore,
  QueuedChatMessage,
} from "../domain/chat-queue";
import {
  loadChatQueues,
  readChatDraft,
  saveChatDraft,
  saveChatQueues,
} from "../domain/chat-recovery";
import {
  cancelForegroundMessages,
  foregroundRequestMessage,
  needsForegroundContinuation,
} from "../domain/foreground-messages";
import { isUnconfirmedConnectorTool } from "../domain/tool-activity";
import { useChatMailContext } from "../domain/use-chat-mail-context";
import { useAgentWorkspace } from "../domain/workspace-context";
import { executeWorkspaceTool } from "../domain/workspace-tools";
import type { ChatViewProps } from "../types";
import { ChatComposer } from "./chat-composer";
import { ChatContextPicker } from "./chat-context-picker";
import { preloadChatMarkdown } from "./chat-message";
import { ChatTranscript } from "./chat-transcript";

type ChatEdit = {
  chatId: string;
  messageId: string;
  originalMessages: UIMessage[];
  source: { chatId: string; messageId: string };
};

type ChatRequestContext = Pick<
  QueuedChatMessage,
  "category" | "context" | "model"
>;
type ChatRetry = {
  kind: "retry";
  messageId: string;
  request?: ChatRequestContext;
  text: string;
};

const ChatSession = ({
  queues,
  sessionId,
  ...props
}: ChatViewProps & {
  queues: ChatQueueStore;
  sessionId?: string;
}) => {
  const workspace = useAgentWorkspace();
  if (!workspace) {
    throw new Error("The assistant needs a mail workspace.");
  }
  const queryClient = useQueryClient();
  const router = useRouter();
  const returnTo = useLocation({ select: (location) => location.href });
  const billing = useQuery({
    queryFn: async ({ signal }) =>
      await rpc.billing.assistantAccess(
        { organizationId: props.mailboxOrganizationId },
        { signal }
      ),
    queryKey: [
      "assistant-billing-access",
      props.mailboxId,
      props.mailboxOrganizationId,
    ],
    staleTime: 30_000,
  });
  const [historyInitialized, setHistoryInitialized] = useState(
    () => props.chatId === null
  );
  const history = useQuery({
    ...chatQueryOptions(props.mailboxId, props.chatId),
    enabled: props.chatId !== null && !historyInitialized,
    refetchOnMount: "always",
  });
  const canUseAiChat = billing.data?.hasAccess === true;
  const canSend = canUseAiChat && historyInitialized;
  useEffect(() => {
    void Promise.allSettled([preloadChatMarkdown()]);
  }, []);
  const userId = authClient.useSession().data?.user.id;
  const activeWorkspace = inboxRouteApi.useSearch({
    select: (search) => search.workspace,
  });
  const threadId = props.chatId ?? props.draftChatKey;
  const [draftSaved, setDraftSaved] = useState(false);
  const isDraft = props.chatId === null && !draftSaved;
  const queueKey = `${workspace.mailboxId}:${isDraft ? "draft" : threadId}`;
  const previousQueueKey = useRef(queueKey);
  // oxlint-disable-next-line react/hook-use-state -- Keep the initial journal snapshot stable for this conversation.
  const [savedDraft] = useState(() => readChatDraft(sessionId, queueKey));
  const [input, setInput] = useState(savedDraft.text);
  const [selectedModel, setSelectedModel] = useState<ChatModel | "auto">(
    savedDraft.model
  );
  const defaults = useQuery({
    ...orpc.chat.defaults.queryOptions(),
    enabled: canUseAiChat,
    refetchOnWindowFocus: "always",
    staleTime: 60_000,
  });
  const choices = defaults.isSuccess ? defaults.data : undefined;
  const modelCatalog: ChatModelCatalog = {
    availableModels: choices?.availableModels ?? [],
    model: choices?.model,
  };
  if (!choices?.availableModels) {
    modelCatalog.status = defaults.isPending
      ? "Loading models…"
      : "Could not load models.";
  }
  const model = choices?.availableModels
    ? (getSelectedChatModel(selectedModel, choices.availableModels)?.value ??
      "auto")
    : selectedModel;
  const [retryReviewMessageId, setRetryReviewMessageId] = useState<
    string | null
  >(null);
  const [newUserMessageId, setNewUserMessageId] = useState<string | null>(null);
  const mailContext = useChatMailContext(
    workspace.mailboxId,
    activeWorkspace === "calendar" ? undefined : props.mailContext,
    savedDraft
  );
  useLayoutEffect(() => {
    const previousKey = previousQueueKey.current;
    previousQueueKey.current = queueKey;
    saveChatDraft(
      sessionId,
      queueKey,
      {
        attached: mailContext.attached,
        dismissed: [...mailContext.dismissed],
        model: selectedModel,
        text: input,
      },
      previousKey
    );
    if (previousKey !== queueKey) {
      updateChatQueue(queues, queueKey, {
        sourceKey: previousKey,
        type: "adopt-draft",
      });
    }
  }, [
    input,
    mailContext.attached,
    mailContext.dismissed,
    queueKey,
    queues,
    selectedModel,
    sessionId,
  ]);
  const inputRef = useRef<TokenFieldHandle>(null);
  const dictation = useDictation({
    boundary: "assistant",
    chatId: props.chatId,
    enabled: canUseAiChat && props.visible !== false,
    mailboxId: workspace.mailboxId,
    onTranscript: (text) => {
      setInput((current) =>
        current.trim() ? `${current.trimEnd()} ${text}` : text
      );
      inputRef.current?.focus();
    },
  });
  // oxlint-disable-next-line react/hook-use-state -- The session identity is fixed until this keyed component unmounts.
  const [tabId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [editSession, setEditSession] = useState<{
    chatId: string;
    opening: boolean;
  } | null>(null);
  const openingEdit = editSession?.opening === true;
  const activeQueueKey =
    editSession === null
      ? queueKey
      : `${workspace.mailboxId}:${editSession.chatId}`;
  const queue = useSelector(
    queues,
    (state) => state.get(activeQueueKey) ?? emptyChatQueue
  );
  const canceling = queue.phase === "canceling";
  const foregroundActive = useSelector(
    workspace.control.state,
    (state) => state.active
  );
  const [completedAssistantMessageId, setCompletedAssistantMessageId] =
    useState<string | null>(null);
  const [interruptionMessage, setInterruptionMessage] = useState("");
  const foregroundRef = useRef<ForegroundSnapshot | null>(null);
  const editRef = useRef<ChatEdit | null>(null);
  const requestContextRef = useRef<{
    messageId: string;
    request: ChatRequestContext;
  } | null>(null);
  const mountedRef = useRef(true);
  const appliedReceipts = useRef(new Set<string>());
  const latestRef = useRef({ props });
  useLayoutEffect(() => {
    latestRef.current = { props };
  });
  const synchronizeHistory = useCallback(
    async (
      chatId: string,
      recovery?: {
        messageId: string;
        setMessages: (update: (messages: UIMessage[]) => UIMessage[]) => void;
      }
    ) => {
      try {
        const savedPage = await queryClient.query({
          ...chatQueryOptions(workspace.mailboxId, chatId),
          ...(recovery === undefined ? {} : { staleTime: 0 }),
        });
        if (!mountedRef.current) {
          return;
        }
        if (recovery !== undefined) {
          const saved = savedPage.messages.find(
            ({ id }) => id === recovery.messageId
          );
          if (saved !== undefined) {
            const [canonical] = toCanonicalTranscript([saved]);
            const parts = new Map(
              canonical?.parts
                .filter(isToolUIPart)
                .map((part) => [part.toolCallId, part])
            );
            recovery.setMessages((messages) =>
              messages.map((message) =>
                message.id === recovery.messageId
                  ? {
                      ...message,
                      parts: message.parts.map((part) =>
                        isToolUIPart(part) && isUnconfirmedConnectorTool(part)
                          ? (parts.get(part.toolCallId) ?? part)
                          : part
                      ),
                    }
                  : message
              )
            );
          }
        }
        if (latestRef.current.props.chatId !== null || chatId !== threadId) {
          return;
        }
        latestRef.current.props.onChatIdChange(threadId);
      } catch (error) {
        toastError(error, {
          boundary: recovery
            ? "assistant-connector-recovery"
            : "assistant-history",
        });
      }
    },
    [queryClient, threadId, workspace.mailboxId]
  );
  const openEditedChat = async (
    edit: ChatEdit,
    setMessages: (messages: UIMessage[]) => void
  ) => {
    setEditSession({ chatId: edit.chatId, opening: true });
    let opened = false;
    try {
      const saved = await queryClient.query({
        ...chatQueryOptions(workspace.mailboxId, edit.chatId),
        retry: false,
      });
      if (mountedRef.current && editRef.current === edit) {
        if (saved.messages.some((message) => message.id === edit.messageId)) {
          opened = true;
          props.onChatIdChange(edit.chatId);
        } else {
          setMessages(edit.originalMessages);
        }
      }
    } catch (error) {
      if (mountedRef.current && editRef.current === edit) {
        setMessages(edit.originalMessages);
        if (
          !(error instanceof Error && "status" in error && error.status === 404)
        ) {
          toastError(error, { boundary: "assistant-history" });
        }
      }
    } finally {
      if (mountedRef.current && editRef.current === edit) {
        editRef.current = null;
        if (!opened) {
          updateChatQueue(queues, queueKey, {
            sourceKey: `${workspace.mailboxId}:${edit.chatId}`,
            type: "return-edit",
          });
          setEditSession(null);
        }
      }
    }
  };
  const refreshMailQueries = async (
    queryKeys: readonly (readonly unknown[])[],
    sent = false
  ) => {
    try {
      await Promise.all([
        ...queryKeys.map(async (queryKey) => {
          await queryClient.invalidateQueries({ queryKey });
        }),
        sent &&
          refreshCachedMailboxQueries(queryClient, workspace.mailboxId, "sent"),
        sent &&
          refreshCachedMailboxQueries(
            queryClient,
            workspace.mailboxId,
            "inbox"
          ),
      ]);
    } catch (error) {
      toastError(error, { boundary: "assistant-mail-refresh" });
    }
  };
  // oxlint-disable-next-line react/hook-use-state -- useChat keeps one transport per session.
  const [transport] = useState(
    // oxlint-disable-next-line react/react-compiler, react/refs -- The transport reads refs only when a request starts, never during render.
    () =>
      new DefaultChatTransport({
        api: getApiUrl("/api/chat"),
        fetch: async (url, init) => {
          const response = await appFetch(url, init);
          if (!response.ok) {
            throw Object.assign(new Error(await response.text()), {
              status: response.status,
            });
          }
          return response;
        },
        prepareSendMessagesRequest: ({ messages, trigger }) => {
          const foreground = foregroundRef.current;
          if (
            !foreground ||
            !workspace.control.isCurrent(foreground.generation)
          ) {
            throw new Error("Start a new request to continue.");
          }
          const edit = editRef.current;
          const message = messages.at(-1);
          return {
            body: {
              category: latestRef.current.props.activeMailbox,
              ...requestContextRef.current?.request,
              ...(edit !== null && message?.id === edit.messageId
                ? { editSource: edit.source }
                : {}),
              foreground: { ...foreground, expiresAt: Date.now() + 120_000 },
              mailboxId: workspace.mailboxId,
              message: foregroundRequestMessage(message),
              threadId: edit?.chatId ?? threadId,
              trigger,
            },
          };
        },
      })
  );
  const chat = useChat({
    id: threadId,
    onError: (error) => {
      const foreground = foregroundRef.current;
      if (
        !mountedRef.current ||
        foreground === null ||
        !workspace.control.isCurrent(foreground.generation)
      ) {
        return;
      }
      setCompletedAssistantMessageId(null);
      toastError(decodeChatStreamError(error), { boundary: "assistant-chat" });
    },
    onFinish: ({
      message,
      messages,
      isAbort,
      isDisconnect,
      isError,
      finishReason,
    }) => {
      const foreground = foregroundRef.current;
      const edit = editRef.current;
      const currentRun =
        mountedRef.current &&
        foreground !== null &&
        workspace.control.isCurrent(foreground.generation);
      let mailboxChanged = false;
      for (const part of message.parts) {
        if (
          !isToolUIPart(part) ||
          part.state !== "output-available" ||
          appliedReceipts.current.has(part.toolCallId)
        ) {
          continue;
        }
        const toolName = part.type.replace("tool-", "");
        if (
          [
            "connector_read",
            "connector_write",
            "linear_list_tools",
            "linear_read",
            "linear_write",
          ].includes(toolName) &&
          typeof part.output === "object" &&
          part.output !== null &&
          "reconnect" in part.output &&
          part.output.reconnect === true
        ) {
          appliedReceipts.current.add(part.toolCallId);
          void queryClient.invalidateQueries({
            queryKey: CONNECTORS_QUERY_KEY,
          });
        }
        if (toolName === "quieter_change") {
          const receipt = quieterChangeReceiptSchema.safeParse(part.output);
          if (receipt.success) {
            appliedReceipts.current.add(part.toolCallId);
            const { action, mailboxId } = receipt.data;
            const [domain] = action.split(".");
            if (domain !== undefined && action.includes(".")) {
              void queryClient.invalidateQueries({ queryKey: [[domain]] });
            }
            if (mailboxId !== undefined) {
              void refreshMailQueries([
                getMessagesQueryKey(mailboxId, "inbox").slice(0, 2),
                getMailboxThreadQueriesKey(mailboxId),
                ["reminders", mailboxId],
                ["reminder-suggestion", mailboxId],
                getChatsQueryKey(mailboxId),
              ]);
            }
            if (
              userId !== undefined &&
              (domain === "calendar" || domain === "connectors")
            ) {
              const mutation = calendarMutationResultSchema.safeParse(
                receipt.data.result
              );
              if (mutation.success) {
                void (async () => {
                  try {
                    await applyCalendarMutationReceipt(
                      queryClient,
                      userId,
                      mutation.data
                    );
                  } catch (error) {
                    toastError(error, {
                      boundary: "assistant-calendar-refresh",
                    });
                  }
                })();
              } else {
                void queryClient.invalidateQueries({
                  queryKey: ["calendar", userId],
                });
              }
            }
            if (domain === "agentInboxes") {
              void queryClient.invalidateQueries({
                queryKey: ["agent-inboxes"],
              });
            }
            if (
              domain === "mail" ||
              domain === "team" ||
              domain === "agentInboxes"
            ) {
              void queryClient.invalidateQueries({
                queryKey: getMailboxesQueryKey(),
              });
            }
          } else {
            const failure = quieterActionErrorSchema.safeParse(part.output);
            if (failure.success) {
              appliedReceipts.current.add(part.toolCallId);
              toastError(failure.data, {
                fallback: failure.data.error,
                report: false,
              });
            }
          }
          continue;
        }
        if (
          toolName === "prepare_bulk_mail" ||
          toolName === "get_bulk_mail_status" ||
          toolName === "stop_bulk_mail"
        ) {
          appliedReceipts.current.add(part.toolCallId);
          const receipt = bulkMailChatReceiptSchema.safeParse(part.output);
          if (receipt.success) {
            const { job } = receipt.data;
            const { queryKey } = orpc.mail.bulkJobs.list.queryOptions({
              input: { mailboxId: job.mailboxId },
            });
            queryClient.setQueryData(queryKey, (jobs) => {
              const current = jobs?.find(({ id }) => id === job.id);
              return current !== undefined && current.updatedAt >= job.updatedAt
                ? jobs
                : [job, ...(jobs ?? []).filter(({ id }) => id !== job.id)];
            });
            void refreshMailQueries([queryKey]);
            if (job.changed > 0 || job.uncertain > 0) {
              void refreshMailQueries([
                getMessagesQueryKey(job.mailboxId, "inbox").slice(0, 2),
                getMailboxThreadQueriesKey(job.mailboxId),
              ]);
            }
          } else {
            const failure = quieterActionErrorSchema.safeParse(part.output);
            if (failure.success) {
              toastError(failure.data, {
                fallback: failure.data.error,
                report: false,
              });
            }
          }
          continue;
        }
        if (toolName === "modify_mail" || toolName === "modify_mail_batch") {
          const changed =
            toolName === "modify_mail_batch"
              ? modifyMailBatchResultSchema
                  .safeParse(part.output)
                  .data?.results.some((result) => result.status === "success")
              : modifyMailResultSchema.safeParse(part.output).data?.status ===
                "success";
          if (changed === true) {
            appliedReceipts.current.add(part.toolCallId);
            mailboxChanged = true;
          }
          continue;
        }
        if (toolName === "create_reminder" || toolName === "change_reminder") {
          const receipt = reminderSchema.safeParse(part.output);
          if (
            receipt.success &&
            receipt.data.mailboxId === workspace.mailboxId
          ) {
            appliedReceipts.current.add(part.toolCallId);
            void queryClient.invalidateQueries({
              queryKey: ["reminders", workspace.mailboxId, "remote"],
            });
            void queryClient.invalidateQueries({
              queryKey: ["reminder-suggestion", workspace.mailboxId],
            });
          }
          continue;
        }
        if (isCalendarWriteToolName(toolName)) {
          const receipt = calendarMutationResultSchema.safeParse(part.output);
          const command = calendarWriteInputSchemas[toolName].safeParse(
            part.input
          );
          const expectedAction = {
            create_calendar_event: "created",
            delete_calendar_event: "deleted",
            respond_to_calendar_event: "responded",
            update_calendar_event: "updated",
          }[toolName];
          if (
            userId !== undefined &&
            receipt.success &&
            command.success &&
            receipt.data.action === expectedAction &&
            receipt.data.connectionId === command.data.connectionId &&
            receipt.data.calendarId === command.data.calendarId &&
            (!("eventId" in command.data) ||
              receipt.data.eventId === command.data.eventId)
          ) {
            appliedReceipts.current.add(part.toolCallId);
            void (async () => {
              try {
                await applyCalendarMutationReceipt(
                  queryClient,
                  userId,
                  receipt.data
                );
              } catch (error) {
                toastError(error, { boundary: "assistant-calendar-refresh" });
              }
            })();
          }
          continue;
        }
        if (
          part.type !== "tool-save_compose_draft" &&
          part.type !== "tool-send_mail"
        ) {
          continue;
        }
        const receipt =
          part.type === "tool-send_mail"
            ? sendMailOutputSchema.safeParse(part.output)
            : saveComposeDraftOutputSchema.safeParse(part.output);
        if (receipt.success) {
          appliedReceipts.current.add(part.toolCallId);
          const held = receipt.data.status === "held" ? receipt.data : null;
          const draftInput = saveComposeDraftInputSchema.safeParse(part.input);
          const draft = draftInput.data?.draft;
          const replyThreadId =
            draft?.draftAnchor?.seededBy === "forward"
              ? undefined
              : (draft?.replyContext?.threadId ??
                draft?.draftAnchor?.sourceThreadId);
          if (currentRun) {
            workspace.getCompose()?.applyReceipt(receipt.data);
          }
          if (held !== null) {
            // oxlint-disable-next-line react/purity -- The stream completion callback runs after render.
            const remainingMs = Date.parse(held.undoUntil) - Date.now();
            showHeldSendToast({
              canUndo: remainingMs > 0,
              mailboxId: workspace.mailboxId,
              notifyOnAccepted: currentRun,
              onReview: (scheduledSendId) => {
                void router.navigate({
                  search: {
                    mailbox: "sent",
                    mailboxId: workspace.mailboxId,
                    query: "",
                    scheduledSendId,
                    view: "inbox",
                  },
                  to: "/",
                });
              },
              queryClient,
              remainingMs,
              reply: !!replyThreadId,
              sendOperationId: held.sendOperationId,
              status: "held",
            });
          }
          const affectedThreadId =
            "threadId" in receipt.data ? receipt.data.threadId : undefined;
          const affectedKeys = [
            getMessagesQueryKey(workspace.mailboxId, "drafts").slice(0, 3),
            ...(held
              ? [
                  orpc.scheduledSends.list.queryOptions({
                    input: { mailboxId: workspace.mailboxId },
                  }).queryKey,
                ]
              : []),
            ...[...new Set([affectedThreadId, replyThreadId])].flatMap((id) =>
              id ? [getThreadQueryKey(workspace.mailboxId, id)] : []
            ),
          ];
          void refreshMailQueries(affectedKeys, receipt.data.status === "sent");
        }
      }
      if (mailboxChanged) {
        void refreshMailQueries([
          getMessagesQueryKey(workspace.mailboxId, "inbox").slice(0, 2),
          getMailboxThreadQueriesKey(workspace.mailboxId),
        ]);
      }
      if (!currentRun) {
        if (edit !== null && isAbort && mountedRef.current) {
          void openEditedChat(edit, chat.setMessages);
        }
        return;
      }
      const interrupted =
        !isAbort && (finishReason === undefined || finishReason === "error");
      if (isDisconnect || (interrupted && !isError)) {
        setInterruptionMessage("The reply was interrupted.");
      } else if (finishReason === "length") {
        setInterruptionMessage("The response was cut short.");
      }
      if (isError || interrupted) {
        chat.setMessages(cancelForegroundMessages(messages));
      }
      const last = messages.at(-1);
      const pending = last?.parts.some(
        (part) =>
          isToolUIPart(part) &&
          (part.state === "input-available" ||
            part.state === "approval-requested")
      );
      const terminal =
        isAbort ||
        isError ||
        interrupted ||
        (pending !== true && !needsForegroundContinuation(messages));
      const lastTool = message.parts.findLast(isToolUIPart);
      const visualTool = message.parts.findLast(
        (part) =>
          isToolUIPart(part) &&
          part.state === "output-available" &&
          [
            "tool-navigate",
            "tool-navigate_calendar",
            "tool-open_compose",
            "tool-open_inline_compose",
            "tool-edit_compose",
            "tool-open_panel",
          ].includes(part.type)
      );
      const panel =
        visualTool?.type === "tool-open_panel" && "input" in visualTool
          ? openPanelInputSchema.safeParse(visualTool.input).data
          : undefined;
      const finished =
        terminal &&
        currentRun &&
        !isError &&
        !isAbort &&
        !interrupted &&
        !isDisconnect;
      const settingsRequested =
        finished &&
        panel?.panel === "settings" &&
        lastTool === visualTool &&
        lastTool?.state === "output-available" &&
        openPanelOutputSchema.safeParse(lastTool.output).data?.generation ===
          foreground.generation;
      const queueHasItems =
        (queues.get().get(activeQueueKey)?.items.length ?? 0) > 0;
      const opensSettings =
        settingsRequested && !queueHasItems && input.trim() === "";
      if (settingsRequested && !opensSettings) {
        toastError(
          {
            message: "Finish your chat messages before opening Settings.",
            status: 409,
          },
          { boundary: "assistant-settings" }
        );
      }
      if (
        finished &&
        visualTool !== undefined &&
        (visualTool.type !== "tool-open_panel" ||
          panel?.panel === "new-calendar-event" ||
          panel?.panel === "snooze")
      ) {
        latestRef.current.props.onRevealWorkspace?.();
      }
      if (terminal) {
        if (isDraft && finished) {
          setDraftSaved(true);
        }
        updateChatQueue(
          queues,
          edit === null ? queueKey : `${workspace.mailboxId}:${edit.chatId}`,
          {
            type:
              isAbort ||
              isError ||
              interrupted ||
              isDisconnect ||
              finishReason === "length" ||
              finishReason === "content-filter"
                ? "pause"
                : "finish",
          }
        );
        setCompletedAssistantMessageId(
          !isAbort && !isError && !interrupted && last?.role === "assistant"
            ? last.id
            : null
        );
        foregroundRef.current = null;
        workspace.control.finish();
      }
      void queryClient.invalidateQueries({
        queryKey: getChatsQueryKey(workspace.mailboxId),
      });
      void queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      if (terminal) {
        const uncertainConnector = message.parts.some(
          isUnconfirmedConnectorTool
        );
        if (opensSettings) {
          // Settings has its own route. Let the chat finish persisting its
          // response, then retain the conversation in the return location.
          const from = new URL(
            router.state.location.href,
            window.location.origin
          );
          from.searchParams.set("chatId", edit?.chatId ?? threadId);
          void (async () => {
            try {
              await router.navigate({
                search: {
                  from: `${from.pathname}${from.search}`,
                  tab: panel.tab ?? "overview",
                },
                to: "/settings",
              });
            } catch (error) {
              toastError(error, { boundary: "assistant-settings" });
            }
          })();
        } else if (edit !== null) {
          void openEditedChat(edit, chat.setMessages);
        } else if (
          uncertainConnector ||
          (props.chatId === null && !isAbort && !isError && !interrupted)
        ) {
          void synchronizeHistory(
            threadId,
            uncertainConnector
              ? { messageId: message.id, setMessages: chat.setMessages }
              : undefined
          );
        }
      }
    },
    onToolCall: async ({ toolCall }) => {
      if (!isForegroundClientToolName(toolCall.toolName)) {
        return;
      }
      const generation = foregroundRef.current?.generation;
      if (
        generation === undefined ||
        !workspace.control.isCurrent(generation)
      ) {
        return;
      }
      try {
        const output = await executeWorkspaceTool(
          workspace,
          toolCall.toolName,
          toolCall.input,
          generation
        );
        if (workspace.control.isCurrent(generation)) {
          void chat.addToolOutput({
            output,
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
          });
        }
      } catch (error) {
        if (workspace.control.isCurrent(generation)) {
          void chat.addToolOutput({
            errorText:
              error instanceof Error
                ? error.message
                : "The action could not be completed.",
            state: "output-error",
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
          });
        }
      }
    },
    sendAutomaticallyWhen: ({ messages }) => {
      const generation = foregroundRef.current?.generation;
      return (
        generation !== undefined &&
        workspace.control.isCurrent(generation) &&
        needsForegroundContinuation(messages)
      );
    },
    throttle: 50,
    transport,
  });
  const { setMessages } = chat;
  const {
    data: savedHistory,
    fetchStatus: historyFetchStatus,
    isSuccess,
  } = history;
  useLayoutEffect(() => {
    if (
      !historyInitialized &&
      !canceling &&
      isSuccess &&
      historyFetchStatus === "idle"
    ) {
      setMessages(
        cancelForegroundMessages(
          toCanonicalTranscript(savedHistory.messages, {
            includeInterruption: true,
          })
        )
      );
      // oxlint-disable-next-line react/set-state-in-effect -- Publish readiness after the external chat session has the saved transcript.
      setHistoryInitialized(true);
    }
  }, [
    canceling,
    historyFetchStatus,
    historyInitialized,
    isSuccess,
    savedHistory,
    setMessages,
  ]);
  const firstOlderPosition = savedHistory?.nextBeforePosition ?? null;
  const olderHistory = useInfiniteQuery(
    olderChatQueryOptions(props.mailboxId, props.chatId, firstOlderPosition)
  );
  const connectorRecovery = useMutation({
    mutationFn: async ({
      action,
      ...target
    }: Parameters<typeof rpc.chat.retryConnectorWrite>[0] & {
      action: "check" | "retry";
    }) =>
      await (action === "check"
        ? rpc.chat.checkConnectorWrite(target)
        : rpc.chat.retryConnectorWrite(target)),
    onError: (error) => {
      toastError(error, { boundary: "chat-connector-recovery" });
    },
    onSuccess: (output, target) => {
      setMessages((messages) =>
        messages.map((message) =>
          message.id === target.messageId
            ? {
                ...message,
                parts: message.parts.map((part) => {
                  if (
                    !isToolUIPart(part) ||
                    part.toolCallId !== target.toolCallId
                  ) {
                    return part;
                  }
                  if (part.state === "output-available") {
                    return { ...part, output };
                  }
                  if (part.state !== "output-error") {
                    return part;
                  }
                  const { errorText: _errorText, ...tool } = part;
                  return { ...tool, output, state: "output-available" };
                }),
              }
            : message
        )
      );
      const confirmPage = (page: Awaited<ReturnType<typeof rpc.chat.get>>) => ({
        ...page,
        messages: page.messages.map((message) =>
          message.id === target.messageId
            ? {
                ...message,
                parts: message.parts.map((part) =>
                  part.toolCallId === target.toolCallId
                    ? {
                        ...part,
                        errorText: undefined,
                        output,
                        state: "output-available",
                      }
                    : part
                ),
              }
            : message
        ),
      });
      const detail = chatQueryOptions(target.mailboxId, target.chatId);
      queryClient.setQueryData(detail.queryKey, (page) =>
        page === undefined ? undefined : confirmPage(page)
      );
      const older = olderChatQueryOptions(
        target.mailboxId,
        target.chatId,
        firstOlderPosition
      );
      queryClient.setQueryData(older.queryKey, (cached) =>
        cached === undefined
          ? undefined
          : { ...cached, pages: cached.pages.map(confirmPage) }
      );
    },
  });
  const olderMessages = useMemo(
    () =>
      cancelForegroundMessages(
        toCanonicalTranscript(
          olderHistory.data?.pages
            .toReversed()
            .flatMap((page) => page.messages) ?? [],
          { includeInterruption: true }
        )
      ),
    [olderHistory.data]
  );
  const transcript = useMemo(() => {
    if (editSession !== null || olderMessages.length === 0) {
      return chat.messages;
    }

    const liveIds = new Set(chat.messages.map(({ id }) => id));
    return [
      ...olderMessages.filter(({ id }) => !liveIds.has(id)),
      ...chat.messages,
    ];
  }, [chat.messages, editSession, olderMessages]);
  const hasOlderMessages =
    historyInitialized &&
    editSession === null &&
    (olderHistory.data === undefined
      ? firstOlderPosition !== null
      : olderHistory.hasNextPage);
  const revealMessage =
    historyInitialized && editSession === null && props.visible !== false
      ? props.revealMessage
      : undefined;
  const missingReveal =
    revealMessage !== undefined &&
    !transcript.some(({ id }) => id === revealMessage.messageId);
  const {
    fetchNextPage: fetchOlder,
    fetchStatus: olderFetchStatus,
    isError: olderError,
  } = olderHistory;
  let olderStatus: "error" | "loading" | "ready" = "ready";
  if (olderHistory.isFetching) {
    olderStatus = "loading";
  } else if (olderError) {
    olderStatus = "error";
  } else if (missingReveal) {
    olderStatus = "loading";
  }
  useEffect(() => {
    if (
      missingReveal &&
      hasOlderMessages &&
      !olderError &&
      olderFetchStatus === "idle"
    ) {
      void fetchOlder({ cancelRefetch: false });
    }
  }, [
    fetchOlder,
    hasOlderMessages,
    missingReveal,
    olderError,
    olderFetchStatus,
  ]);
  const chatRef = useRef(chat);
  useLayoutEffect(() => {
    chatRef.current = chat;
  });

  useEffect(() => {
    mountedRef.current = true;
    const cancelServer = async (
      assistantMessageId: string,
      chatId: string,
      beforeAdmission: boolean
    ) => {
      try {
        await rpc.chat.cancel({
          assistantMessageId,
          beforeAdmission,
          chatId,
          mailboxId: workspace.mailboxId,
        });
      } catch (error) {
        toastError(error, { boundary: "assistant-cancel" });
      }
    };
    const cancel = () => {
      const foreground = foregroundRef.current;
      if (!foreground || workspace.control.isCurrent(foreground.generation)) {
        return;
      }
      foregroundRef.current = null;
      setCompletedAssistantMessageId(null);
      const activeChatId = editRef.current?.chatId ?? threadId;
      const canceledQueueKey =
        editRef.current === null
          ? queueKey
          : `${workspace.mailboxId}:${activeChatId}`;
      updateChatQueue(queues, canceledQueueKey, { type: "cancel" });
      const stopped = chatRef.current.stop();
      chatRef.current.setMessages(
        cancelForegroundMessages(chatRef.current.messages)
      );
      void (async () => {
        await Promise.allSettled([
          stopped,
          cancelServer(
            foreground.exchangeId,
            activeChatId,
            isDraft || editRef.current !== null
          ),
        ]);
        void queryClient.invalidateQueries({
          queryKey: getChatsQueryKey(workspace.mailboxId),
        });
        void queryClient.invalidateQueries({
          queryKey: getChatQueryKey(workspace.mailboxId, activeChatId),
        });
        void queryClient.invalidateQueries({
          queryKey: USER_BILLING_QUERY_KEY,
        });
        const stoppedMessage = chatRef.current.messages.find(
          ({ id }) => id === foreground.exchangeId
        );
        if (
          mountedRef.current &&
          activeChatId === threadId &&
          stoppedMessage?.parts.some(isUnconfirmedConnectorTool) === true
        ) {
          void synchronizeHistory(activeChatId, {
            messageId: foreground.exchangeId,
            setMessages: chatRef.current.setMessages,
          });
        }
        updateChatQueue(queues, canceledQueueKey, { type: "canceled" });
      })();
    };
    const subscription = workspace.control.state.subscribe(() => {
      if (
        workspace.control.state.get().generation !==
        foregroundRef.current?.generation
      ) {
        cancel();
      }
    });
    return () => {
      mountedRef.current = false;
      const foreground = foregroundRef.current;
      if (
        foreground !== null &&
        workspace.control.isCurrent(foreground.generation)
      ) {
        workspace.control.cancel();
      }
      subscription.unsubscribe();
    };
  }, [
    isDraft,
    queryClient,
    queueKey,
    queues,
    synchronizeHistory,
    threadId,
    workspace,
  ]);

  const streaming = chat.status === "streaming" || chat.status === "submitted";
  const requestPending =
    !canceling &&
    (chat.status === "submitted" ||
      (busy && foregroundActive && chat.status === "ready"));
  const approvals = chat.messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      if (!isToolUIPart(part) || part.state !== "approval-requested") {
        return [];
      }
      const toolName = part.type.replace("tool-", "");
      const actionReview =
        toolName === "quieter_change"
          ? resolveQuieterActionReview({
              input: part.input,
              transcript: [message],
            })
          : undefined;
      const mailReview = resolveMailMutationReview({
        input: part.input,
        toolName,
      });
      return [
        {
          actionReview,
          approve: () => {
            if (
              foregroundRef.current &&
              workspace.control.isCurrent(foregroundRef.current.generation)
            ) {
              if (toolName === "send_mail") {
                const proposed = sendMailInputSchema.safeParse(part.input);
                const current = workspace.getCompose()?.read();
                if (
                  !proposed.success ||
                  current?.draftId !== proposed.data.draft.draftId ||
                  current.draftRevision !== proposed.data.draft.draftRevision
                ) {
                  void chat.addToolApprovalResponse({
                    approved: false,
                    id: part.approval.id,
                    reason:
                      "The draft changed. Review the current draft before sending.",
                  });
                  return;
                }
              }
              if (toolName === "quieter_change" && actionReview === undefined) {
                void chat.addToolApprovalResponse({
                  approved: false,
                  id: part.approval.id,
                  reason:
                    "Preview this exact change before requesting approval again.",
                });
                return;
              }
              if (
                (toolName === "modify_mail" ||
                  toolName === "modify_mail_batch") &&
                mailReview === undefined
              ) {
                void chat.addToolApprovalResponse({
                  approved: false,
                  id: part.approval.id,
                  reason: "Review this exact mail change before continuing.",
                });
                return;
              }
              if (isCalendarWriteToolName(toolName)) {
                if (
                  resolveCalendarWriteReview({
                    input: part.input,
                    toolName,
                    transcript: [message],
                  }) === undefined
                ) {
                  void chat.addToolApprovalResponse({
                    approved: false,
                    id: part.approval.id,
                    reason:
                      "Read the destination calendar and current event before requesting approval again.",
                  });
                  return;
                }
                void chat.addToolApprovalResponse({
                  approved: true,
                  id: part.approval.id,
                });
                return;
              }
              if (
                (toolName === "linear_write" ||
                  toolName === "connector_write") &&
                (toolName === "linear_write"
                  ? resolveLinearToolReview
                  : resolveConnectorWriteReview)({
                  input: part.input,
                  transcript: [message],
                }) === undefined
              ) {
                void chat.addToolApprovalResponse({
                  approved: false,
                  id: part.approval.id,
                });
                return;
              }
              void chat.addToolApprovalResponse({
                approved: true,
                id: part.approval.id,
              });
            }
          },
          calendarReview: isCalendarWriteToolName(toolName)
            ? resolveCalendarWriteReview({
                input: part.input,
                toolName,
                transcript: [message],
              })
            : undefined,
          connectorReview:
            toolName === "connector_write"
              ? resolveConnectorWriteReview({
                  input: part.input,
                  transcript: [message],
                })
              : undefined,
          deny: () => {
            if (
              foregroundRef.current &&
              workspace.control.isCurrent(foregroundRef.current.generation)
            ) {
              void chat.addToolApprovalResponse({
                approved: false,
                id: part.approval.id,
              });
            }
          },
          id: part.approval.id,
          linearReview:
            toolName === "linear_write"
              ? resolveLinearToolReview({
                  input: part.input,
                  transcript: [message],
                })
              : undefined,
          mailReview,
          toolCallId: part.toolCallId,
          toolName: part.type.replace("tool-", ""),
        },
      ];
    })
  );
  const savedRetry =
    savedHistory?.messages
      .at(-1)
      ?.parts.some((part) => part.type === "data-foreground-failed") === true;
  const savedInterruption = savedRetry
    ? savedHistory?.messages
        .at(-1)
        ?.parts.find((part) => part.type === "data-chat-interruption")?.data
    : undefined;
  const errorMessage = streaming
    ? ""
    : interruptionMessage ||
      (chat.error ? decodeChatStreamError(chat.error).message : "") ||
      (typeof savedInterruption === "string" ? savedInterruption : "");
  const lastUserIndex = chat.messages.findLastIndex(
    (message) => message.role === "user"
  );
  const lastUserMessage =
    lastUserIndex === -1 ? undefined : chat.messages[lastUserIndex];
  const lastUserText =
    lastUserMessage?.parts
      .flatMap((part) =>
        part.type === "text" && typeof part.text === "string" ? [part.text] : []
      )
      .join(" ") ?? "";
  const retriedTurnOpen =
    lastUserMessage !== undefined &&
    !chat.messages
      .slice(lastUserIndex + 1)
      .some(
        (message) =>
          message.role === "assistant" &&
          message.parts.some(
            (part) =>
              isToolUIPart(part) ||
              (part.type === "text" && part.text.trim() !== "")
          )
      );
  const canRetry =
    errorMessage !== "" &&
    (savedRetry || chat.error !== undefined || interruptionMessage !== "") &&
    lastUserText.trim() !== "" &&
    retriedTurnOpen &&
    !streaming &&
    approvals.length === 0 &&
    canUseAiChat;
  const turnActive = foregroundActive || streaming || approvals.length > 0;
  const accessDenied = billing.data !== undefined && !canUseAiChat;
  const composerDisabled = accessDenied || openingEdit;
  const audioActive =
    dictation.isRecording || dictation.isStarting || dictation.isTranscribing;
  const submissionBlocked =
    !canSend ||
    composerDisabled ||
    audioActive ||
    turnActive ||
    busy ||
    canceling;
  const queueing = turnActive || busy || canceling || queue.items.length > 0;
  const readRetryRequest = (messageId: string) => {
    const saved = chatReplySnapshotSchema.safeParse(
      savedHistory?.messages
        .find(({ id }) => id === messageId)
        ?.parts.find((part) => part.type === "data-chat-request")?.data
    );
    if (saved.success) {
      return saved.data;
    }
    const local = requestContextRef.current;
    return local?.messageId === messageId ? local.request : undefined;
  };
  const submit = async (
    resubmit?:
      | { kind: "edit"; messageId: string; text: string }
      | ChatRetry
      | { kind: "queued"; message: QueuedChatMessage },
    suggestion?: string
  ) => {
    const text = (
      resubmit?.kind === "queued"
        ? resubmit.message.text
        : (resubmit?.text ?? suggestion ?? input)
    ).trim();
    if (
      !text ||
      submissionBlocked ||
      workspace.control.state.get().active ||
      editRef.current !== null
    ) {
      return;
    }
    let edit: ChatEdit | null = null;
    let editIndex = -1;
    if (resubmit?.kind === "edit") {
      editIndex = transcript.findIndex(
        (message) =>
          message.id === resubmit.messageId && message.role === "user"
      );
      if (props.chatId === null || editIndex === -1) {
        return;
      }
      edit = {
        chatId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        originalMessages: chat.messages,
        source: { chatId: props.chatId, messageId: resubmit.messageId },
      };
    }
    const runQueueKey =
      edit === null ? queueKey : `${workspace.mailboxId}:${edit.chatId}`;
    updateChatQueue(queues, runQueueKey, { type: "start" });
    setBusy(true);
    setCompletedAssistantMessageId(null);
    setInterruptionMessage("");
    const generation = workspace.control.begin();
    try {
      const snapshot = workspace.read();
      let messageId = edit?.messageId ?? crypto.randomUUID();
      let request: ChatRequestContext = {
        category: props.activeMailbox,
        context: mailContext.context,
        model: model === "auto" ? undefined : model,
      };
      if (resubmit?.kind === "queued") {
        const { category, context, model: queuedModel } = resubmit.message;
        messageId = resubmit.message.id;
        request = { category, context, model: queuedModel };
      } else if (resubmit?.kind === "retry") {
        ({ messageId } = resubmit);
        const recovered = readRetryRequest(messageId) ?? resubmit.request;
        if (recovered === undefined) {
          throw new Error(
            "Review the current model and context before retrying."
          );
        }
        request = recovered;
      }
      const { context } = request;
      if (choices?.availableModels) {
        request = {
          ...request,
          model: getSelectedChatModel(request.model, choices.availableModels)
            ?.value,
        };
      }
      requestContextRef.current = { messageId, request };
      foregroundRef.current = foregroundSnapshotSchema.parse({
        calendar: snapshot.calendar,
        capabilities:
          snapshot.workspace === "calendar"
            ? ["navigate", "modify_calendar"]
            : [
                "navigate",
                "compose",
                "edit_compose",
                "save_draft",
                "send_mail",
                "modify_mail",
                "modify_calendar",
              ],
        draftId: snapshot.draftId,
        draftRevision: snapshot.draftRevision,
        exchangeId: crypto.randomUUID(),
        expiresAt: Date.now() + 120_000,
        generation,
        query: context.query,
        selectedMessageId:
          context.messageIds?.includes(snapshot.selectedMessageId ?? "") ===
          true
            ? snapshot.selectedMessageId
            : undefined,
        selectedThreadId: context.threadId,
        tabId,
        view: snapshot.view,
        workspace: snapshot.workspace,
      });
      if (resubmit === undefined && suggestion === undefined) {
        setInput("");
      }
      chat.clearError();
      if (edit !== null) {
        editRef.current = edit;
        setEditSession({ chatId: edit.chatId, opening: false });
        chat.setMessages(transcript.slice(0, editIndex));
      }
      if (resubmit?.kind === "retry") {
        await chat.sendMessage({
          messageId: resubmit.messageId,
          parts: [{ text, type: "text" }],
          role: "user",
        });
      } else {
        setNewUserMessageId(messageId);
        await chat.sendMessage({
          id: messageId,
          parts: [{ text, type: "text" }],
          role: "user",
        });
      }
    } catch (error) {
      if (edit !== null && editRef.current === edit) {
        editRef.current = null;
        setEditSession(null);
        chat.setMessages(edit.originalMessages);
      }
      if (resubmit === undefined && suggestion === undefined) {
        setInput(text);
      }
      if (resubmit?.kind === "queued") {
        updateChatQueue(queues, runQueueKey, {
          message: resubmit.message,
          type: "restore",
        });
      } else {
        updateChatQueue(queues, runQueueKey, { type: "pause" });
      }
      if (workspace.control.isCurrent(generation)) {
        foregroundRef.current = null;
        workspace.control.finish();
      }
      toastError(error, { boundary: "assistant-submit" });
    } finally {
      setBusy(false);
    }
  };
  const sendOrQueue = (suggestion?: string) => {
    const text = (suggestion ?? input).trim();
    if (
      !text ||
      text.length > CHAT_PROMPT_MAX_LENGTH ||
      !canSend ||
      composerDisabled ||
      audioActive
    ) {
      return;
    }
    if (!queueing && !workspace.control.state.get().active) {
      void submit(undefined, suggestion);
      return;
    }
    updateChatQueue(queues, activeQueueKey, {
      message: {
        category: props.activeMailbox,
        context: mailContext.context,
        id: crypto.randomUUID(),
        ...(model === "auto" ? {} : { model }),
        text,
      },
      type: "add",
    });
    if (suggestion === undefined) {
      setInput("");
    }
  };
  const drainQueue = useEffectEvent(() => {
    const next = queues.get().get(queueKey);
    const message = next?.items[0];
    if (
      submissionBlocked ||
      editRef.current !== null ||
      editSession !== null ||
      workspace.control.state.get().active ||
      next?.phase !== "ready" ||
      message === undefined
    ) {
      return;
    }
    updateChatQueue(queues, queueKey, { id: message.id, type: "take" });
    void submit({ kind: "queued", message });
  });
  useEffect((): (() => void) | undefined => {
    if (
      !submissionBlocked &&
      queue.phase === "ready" &&
      queue.items.length > 0
    ) {
      const scheduled = window.setTimeout(() => {
        drainQueue();
      }, 0);
      return () => {
        window.clearTimeout(scheduled);
      };
    }
    return undefined;
  }, [queue, submissionBlocked]);

  const historyUnavailable =
    !historyInitialized && history.isError && !history.isFetching;
  const billingUnavailable = billing.data === undefined && billing.isError;
  let transcriptError = errorMessage;
  let retry: (() => void) | undefined;
  if (historyUnavailable) {
    transcriptError = "Could not load this conversation.";
    retry = () => {
      void history.refetch();
    };
  } else if (billingUnavailable) {
    transcriptError = "Could not check assistant access.";
    retry = () => {
      void billing.refetch();
    };
  } else if (canRetry && lastUserMessage !== undefined) {
    retry = () => {
      const next: ChatRetry = {
        kind: "retry",
        messageId: lastUserMessage.id,
        text: lastUserText,
      };
      if (readRetryRequest(next.messageId) !== undefined) {
        void submit(next);
        return;
      }
      setRetryReviewMessageId(next.messageId);
    };
  }

  const retryReview: (ChatRetry & { request: ChatRequestContext }) | undefined =
    !historyUnavailable &&
    !billingUnavailable &&
    canRetry &&
    lastUserMessage !== undefined &&
    retryReviewMessageId === lastUserMessage.id
      ? {
          kind: "retry",
          messageId: lastUserMessage.id,
          request: {
            category: props.activeMailbox,
            context: mailContext.context,
            model: model === "auto" ? undefined : model,
          },
          text: lastUserText,
        }
      : undefined;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-assistant-loading={streaming || busy || openingEdit ? "" : undefined}
    >
      {props.chatId !== null && !historyInitialized && !historyUnavailable ? (
        <output className="p-4 text-body-sm text-muted-fg">
          Loading conversation…
        </output>
      ) : null}
      {transcript.length > 0 ||
      hasOlderMessages ||
      missingReveal ||
      transcriptError !== "" ||
      requestPending ? (
        <ChatTranscript
          completedAssistantMessageId={completedAssistantMessageId}
          docked={props.docked}
          edit={
            props.chatId !== null && canSend
              ? {
                  disabled: submissionBlocked,
                  onSubmit: (messageId, text) => {
                    void submit({ kind: "edit", messageId, text });
                  },
                }
              : undefined
          }
          messages={transcript}
          revealMessage={revealMessage}
          olderMessages={
            hasOlderMessages
              ? {
                  matching: missingReveal,
                  onLoad: () => {
                    void fetchOlder({ cancelRefetch: false });
                  },
                  status: olderStatus,
                }
              : undefined
          }
          missingReveal={missingReveal && !hasOlderMessages}
          isStreaming={streaming}
          newUserMessageId={newUserMessageId}
          requestPending={requestPending}
          approvals={approvals}
          errorMessage={transcriptError}
          onQuote={
            composerDisabled
              ? undefined
              : (text) => {
                  const quote = text
                    .trim()
                    .split(/\r?\n/u)
                    .map((line) => `> ${line}`)
                    .join("\n");
                  const nextDraft = [input.trimEnd(), quote]
                    .filter(Boolean)
                    .join("\n\n");
                  if (nextDraft.length + 2 > CHAT_PROMPT_MAX_LENGTH) {
                    toastError(
                      new Error("Chat quote exceeds the draft limit."),
                      {
                        fallback:
                          "This quote is too long for the draft. Copy a shorter passage.",
                        report: false,
                      }
                    );
                    return;
                  }
                  setInput(`${nextDraft}\n\n`);
                  inputRef.current?.focus();
                }
          }
          onSuggestion={sendOrQueue}
          onRetry={retry}
          recoverConnectorWrite={
            streaming || requestPending || props.chatId === null
              ? undefined
              : {
                  pendingToolCallId: connectorRecovery.isPending
                    ? connectorRecovery.variables.toolCallId
                    : undefined,
                  run: (messageId, toolCallId, action) => {
                    if (props.chatId === null || connectorRecovery.isPending) {
                      return;
                    }
                    connectorRecovery.mutate({
                      action,
                      chatId: props.chatId,
                      mailboxId: props.mailboxId,
                      messageId,
                      toolCallId,
                    });
                  },
                }
          }
        />
      ) : null}
      {accessDenied ? (
        <div className="flex flex-col items-start gap-1 px-5.5 py-4">
          <p className="text-body-sm text-muted-fg">
            Chat requires a plan with AI credits.
          </p>
          <Button
            nativeButton={false}
            render={
              <Link
                to="/settings"
                search={{ from: returnTo, tab: "billing" }}
              />
            }
            size="text"
            variant="subtle-link"
          >
            View plans
          </Button>
        </div>
      ) : null}
      {retryReview === undefined ? null : (
        <div className="shrink-0 px-2 pt-2">
          <Surface padding="snug" variant="detail">
            <div className="space-y-3">
              <div className="space-y-1">
                <Text size="sm" weight="medium">
                  Review retry
                </Text>
                <Text size="sm" tone="muted">
                  The original model and context are unavailable. Retry with
                  this conversation’s current selection.
                </Text>
              </div>
              <ul className="space-y-1 text-body-sm text-muted-fg">
                <li>
                  Model{" "}
                  {retryReview.request.model === undefined
                    ? "Auto"
                    : (getSelectedChatModel(
                        retryReview.request.model,
                        modelCatalog.availableModels
                      )?.label ?? "selected model")}
                </li>
                <li>
                  {mailContext.contextItems.length > 0
                    ? mailContext.contextItems
                        .map(({ label }) => label)
                        .join(", ")
                    : "No attached mail context"}
                </li>
              </ul>
              <ActionFooter>
                <Button
                  onClick={() => {
                    setRetryReviewMessageId(null);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Cancel
                </Button>
                <Button
                  disabled={submissionBlocked}
                  onClick={() => {
                    setRetryReviewMessageId(null);
                    void submit(retryReview);
                  }}
                  size="sm"
                  type="button"
                >
                  Retry
                </Button>
              </ActionFooter>
            </div>
          </Surface>
        </div>
      )}
      <ChatComposer
        mailboxId={workspace.mailboxId}
        placeholder={
          activeWorkspace === "calendar"
            ? "Ask about your calendar…"
            : undefined
        }
        input={input}
        inputRef={inputRef}
        model={model}
        modelCatalog={modelCatalog}
        onModelChange={setSelectedModel}
        recording={dictation.isRecording}
        recordingAnalyser={dictation.analyser}
        recordingSupported={dictation.isSupported}
        startingRecording={dictation.isStarting}
        transcribing={dictation.isTranscribing}
        onToggleDictation={() => {
          void dictation.toggle();
        }}
        onCancelDictation={() => {
          dictation.cancel();
        }}
        disabled={composerDisabled}
        sendDisabled={!canSend}
        streaming={turnActive}
        queueing={queueing}
        queue={{
          canResume: !submissionBlocked,
          items: queue.items,
          onRemove: (id) => {
            updateChatQueue(queues, activeQueueKey, { id, type: "remove" });
          },
          onResume: () => {
            updateChatQueue(queues, activeQueueKey, { type: "resume" });
          },
          paused: queue.phase === "paused" || canceling,
        }}
        contextItems={mailContext.contextItems}
        contextPicker={
          <ChatContextPicker
            attachedMessageIds={mailContext.attachedMessageIds}
            disabled={composerDisabled}
            mailboxId={workspace.mailboxId}
            initialCategory={props.activeMailbox}
            onSelect={mailContext.handleAttach}
          />
        }
        onRemoveContext={mailContext.handleRemove}
        onInputChange={setInput}
        onInputKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            sendOrQueue();
          }
        }}
        onStop={() => {
          setCompletedAssistantMessageId(null);
          workspace.control.cancel();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          sendOrQueue();
        }}
      />
    </div>
  );
};

const ChatQueueSession = ({
  sessionId,
  ...props
}: ChatViewProps & { sessionId?: string }) => {
  // oxlint-disable-next-line react/hook-use-state -- Journal hydration runs only when this session store mounts.
  const [restored] = useState(() => loadChatQueues(sessionId));
  const queues = useCreateStore<ChatQueues>(restored);
  useEffect(() => {
    const subscription = queues.subscribe((items) => {
      saveChatQueues(sessionId, items);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [queues, sessionId]);
  return (
    <ChatSession
      key={`${props.mailboxId}:${props.chatId ?? props.draftChatKey}`}
      {...props}
      queues={queues}
      sessionId={sessionId}
    />
  );
};

export const ChatView = (props: ChatViewProps) => {
  const sessionId = authClient.useSession().data?.session.id;
  return (
    <ChatQueueSession
      key={sessionId ?? "anonymous"}
      {...props}
      sessionId={sessionId}
    />
  );
};
