"use client";

import {
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowExpandDiagonalIcon,
  ArrowShrinkIcon,
  Attachment01Icon,
  Cancel01Icon,
  Delete02Icon,
  Loading03Icon,
  File01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
import {
  ComposeEditor,
  ComposeEditorBody,
  ComposeEditorToolbar,
} from "@quieter/app/features/compose/components/compose-editor";
import type { ComposeEditorHandle } from "@quieter/app/features/compose/components/compose-editor";
import { SaveSnippetDialog } from "@quieter/app/features/compose/components/save-snippet-dialog";
import { ComposeScheduleSend } from "@quieter/app/features/compose/components/schedule-send-picker";
import {
  getDraftStatusMessage,
  useComposeDialogController,
} from "@quieter/app/features/compose/components/use-compose-dialog-controller";
import type {
  ComposeDialogController,
  PreparedComposeSenderSwitch,
} from "@quieter/app/features/compose/components/use-compose-dialog-controller";
import type { ComposeSnippetContent } from "@quieter/app/features/compose/domain/compose-commands";
import {
  deleteComposeDraft,
  hasComposeDraftContent,
  getComposeAttachmentBudgetError,
  normalizeComposeBodyHtml,
  prepareLoadedComposeDraft,
  clearComposeDraftRuntimeFiles,
  createRecoveredComposeCopy,
  createEmptyComposeDraft,
  loadComposeRuntimeFile,
  textToComposeBodyHtml,
} from "@quieter/app/features/compose/domain/draft";
import type { ComposeDraftState } from "@quieter/app/features/compose/domain/draft";
import { findRecoverableComposeDraft } from "@quieter/app/features/compose/domain/draft-recovery";
import { ShortcutHint } from "@quieter/app/features/hotkeys/components/shortcut-hint";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  hasOpenBlockingOverlay,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import {
  appEaseOut,
  appMotionDuration,
  getAppPresenceMotion,
} from "@quieter/app/features/motion/app-motion";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { ComposeFollowUp } from "@quieter/app/features/reminders/compose-follow-up";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import { useAudioRecorder } from "@quieter/app/lib/audio-recorder";
import {
  MAX_TRANSCRIPTION_AUDIO_DURATION_MS,
  prepareTranscriptionRecording,
} from "@quieter/app/lib/audio-transcription";
import { authClient } from "@quieter/app/lib/auth";
import { draftRecoveryJournal } from "@quieter/app/lib/draft-recovery-journal";
import { toastError } from "@quieter/app/lib/error-toast";
import { deleteDemoDraft } from "@quieter/app/lib/gmail/demo-mail";
import {
  formatAttachmentSize,
  MESSAGE_ATTACHMENT_DRAG_TYPE,
  readMessageAttachmentDrop,
} from "@quieter/app/lib/mail/attachments";
import { refreshCachedMailboxQueries } from "@quieter/app/lib/mail/inbox-query/index";
import { deleteManagedDemoDraft } from "@quieter/app/lib/managed-mail/demo-managed-mail";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import {
  extractMailAddress,
  findInvalidMailAddresses,
  getSnippetFieldLabel,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import {
  composeSenderAddressSchema,
  resolveMailSender,
} from "@quieter/mail/compose/sender";
import type { MailboxCapabilities } from "@quieter/mail/data-plane";
import type { MailboxProvider } from "@quieter/mail/search";
import { parseSender } from "@quieter/mail/thread-list";
import type { RouterInputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  ComposerEditorFrame,
  ComposerFieldGroup,
  ComposerFieldRow,
  ComposerFrame,
} from "@quieter/ui/composer-chrome";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Field, FieldControl, FieldError, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { entranceMotionVariants } from "@quieter/ui/motion";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@quieter/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Text } from "@quieter/ui/text";
import { TextFieldInput } from "@quieter/ui/text-field";
import { toast } from "@quieter/ui/toast";
import { ToolbarButton } from "@quieter/ui/toolbar";
import { useSelector } from "@tanstack/react-form";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  AnimatePresence,
  domAnimation,
  LazyMotion,
  m,
  useReducedMotion,
} from "motion/react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";

import { snippetOptions } from "../../../lib/mail/snippets";
import { ComposeMeetingProposal } from "../../calendar/components/meeting-proposal-picker";
import type { MeetingReplyTarget } from "../../calendar/domain/meeting-proposals";
import { ComposeAttachmentPreview } from "./compose-attachment-preview";
import { ComposeRecipientField } from "./compose-recipient-field";
import {
  ComposeSaveStatus,
  ComposeWorkspaceHeader,
} from "./compose-workspace-header";
import { HeldSendNotice } from "./held-send-notice";
import type { RestoreUndoneDraft } from "./held-send-toast";
import { useRecipientSuggestionScope } from "./use-recipient-suggestions";

export type ComposeSenderMailbox = {
  capabilities: Pick<MailboxCapabilities, "canSetSenderName" | "canSend">;
  id: string;
  provider?: MailboxProvider;
  emailAddress: string;
  displayName: string | null;
  senderDomain?: string | null;
};

const getSnippetContext = (
  sender: ComposeSenderMailbox | undefined,
  senderEmail: string | null | undefined,
  senderName: string,
  to: string
) => {
  const values: SnippetContextValues = {};
  if (sender) {
    values["sender.name"] = resolveMailSender(
      sender,
      sender.capabilities.canSetSenderName ? senderName : undefined,
      senderEmail ?? undefined
    ).name;
    if (senderEmail) {
      values["sender.email"] = senderEmail;
    }
  }
  const recipients = splitMailAddressList(to);
  if (recipients.length === 1 && findInvalidMailAddresses(to).length === 0) {
    const recipient = parseSender(recipients[0]);
    values["recipient.email"] = recipient.email;
    if (recipient.name && recipients[0] !== extractMailAddress(recipients[0])) {
      values["recipient.name"] = recipient.name;
    }
  }
  return values;
};

export type ComposeSurfaceProps = {
  openingReply?: {
    composing: boolean;
    field: RefObject<HTMLTextAreaElement | null>;
    finish: () => void;
  };
  allowSenderSwitch?: boolean;
  beforeNavigate?: () => Promise<void>;
  actionDraft?: ComposeDraftState | null;
  className?: string;
  demoMode?: boolean;
  initialDraft?: ComposeDraftState | null;
  initialDraftNeedsSave?: boolean;
  managedDemoMode?: boolean;
  mailboxId: string | null;
  onClose: () => void;
  onManageSnippets?: () => void;
  onOpenSidebar?: () => void;
  onRestoreUndoneSend?: RestoreUndoneDraft;
  onSenderSwitch?: (
    mailboxId: string,
    currentDraft: ComposeDraftState,
    transferDraft: ComposeDraftState,
    hasAuthoredContent: boolean,
    handoff: Pick<
      PreparedComposeSenderSwitch,
      "completeSenderSwitch" | "isCurrent"
    >
  ) => Promise<boolean>;
  persistDrafts?: boolean;
  senderEmail?: string | null;
  senderMailbox?: ComposeSenderMailbox | null;
  senderMailboxes?: ComposeSenderMailbox[];
  senderUnavailable?: boolean;
  variant?: "inline" | "workspace";
};

type ComposeWorkspaceProps = Omit<
  ComposeSurfaceProps,
  "className" | "variant"
> & {
  onOpenSidebar: () => void;
  onSwitchSenderMailbox?: (mailboxId: string) => Promise<void>;
};

type ComposeFormFieldProps = Pick<
  ComposeDialogController,
  "handleUserDraftChange" | "form"
> & {
  disabled?: boolean;
  label: string;
  name: "subject";
  placeholder?: string;
};

const ComposeFormField = ({
  handleUserDraftChange,
  disabled,
  form,
  label,
  name,
  placeholder,
}: ComposeFormFieldProps) => (
  <form.Field name={name}>
    {(field) => {
      const [error] = field.state.meta.errors;
      return (
        <ComposerFieldRow
          error={error ? (error.message ?? "Invalid value") : undefined}
          label={label}
        >
          <FieldControl
            aria-invalid={!!error}
            chrome="composer"
            disabled={disabled}
            onBlur={() => {
              field.handleBlur();
            }}
            onChange={(event) => {
              handleUserDraftChange();
              field.handleChange(event.currentTarget.value);
            }}
            placeholder={placeholder}
            value={field.state.value}
          />
        </ComposerFieldRow>
      );
    }}
  </form.Field>
);

const SenderIdentity = ({
  address,
  stacked = false,
  name,
}: {
  address: string;
  stacked?: boolean;
  name?: string;
}) => (
  <span
    className={cn("flex min-w-0 gap-x-2 text-left", {
      "flex-col gap-y-0.5 py-1": stacked,
      "items-baseline": !stacked,
    })}
  >
    {name ? (
      <Text
        as="span"
        className={cn("max-w-full", { "hidden @md:inline": !stacked })}
        size="sm"
        title={name}
        truncate
      >
        {name}
      </Text>
    ) : null}
    <Text
      as="span"
      className="max-w-full"
      size="caption"
      title={address}
      tone={name ? "muted" : "default"}
      truncate
    >
      {address}
    </Text>
  </span>
);

// Renames in place on the attachment chip: Enter or leaving the field saves, Escape keeps the old name.
const AttachmentNameField = ({
  attachment,
  onFinish,
  onSave,
}: {
  attachment: ComposeDraftState["attachments"][number];
  onFinish: (returnFocus: boolean) => void;
  onSave: (id: string, name: string) => void;
}) => {
  const [name, setName] = useState(attachment.name);
  const finished = useRef(false);
  const invalid = !name.trim() || /[\r\n\0]/u.test(name);
  const initialName = attachment.name;
  const selectBaseName = useCallback(
    (input: HTMLInputElement | null) => {
      input?.focus({ preventScroll: true });
      const extension = initialName.lastIndexOf(".");
      input?.setSelectionRange(
        0,
        extension > 0 ? extension : initialName.length
      );
    },
    [initialName]
  );
  const finish = (save: boolean, returnFocus: boolean) => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    if (save && !invalid) {
      onSave(attachment.id, name);
    }
    onFinish(returnFocus);
  };
  return (
    <Input
      aria-invalid={invalid}
      aria-label={`Rename ${attachment.name}`}
      className="w-64 max-w-full"
      onBlur={() => {
        finish(true, false);
      }}
      onChange={(event) => {
        setName(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Enter") {
          // The composer form must not submit from here.
          event.preventDefault();
          event.stopPropagation();
          if (!invalid) {
            finish(true, true);
          }
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(false, true);
        }
      }}
      ref={selectBaseName}
      size="sm"
      value={name}
    />
  );
};

const ReadyComposeSurface = ({
  openingReply,
  allowSenderSwitch = false,
  beforeNavigate,
  actionDraft,
  className,
  demoMode = false,
  initialDraft = null,
  initialDraftNeedsSave = false,
  managedDemoMode = false,
  mailboxId,
  onClose,
  onManageSnippets,
  onOpenSidebar,
  onRestoreUndoneSend,
  onSenderSwitch,
  persistDrafts = true,
  senderEmail: fallbackSenderEmail,
  senderMailbox,
  senderMailboxes,
  senderUnavailable = false,
  variant = "workspace",
}: ComposeSurfaceProps) => {
  const queryClient = useQueryClient();
  const userId = authClient.useSession().data?.user.id;
  const reducedMotion = useReducedMotion();
  const composeEditorRef = useRef<ComposeEditorHandle | null>(null);
  const composeFormRef = useRef<HTMLFormElement>(null);
  const focusComposeRecipientField = useCallback(() => {
    // The To field can be an input or a collapsed recipient button.
    composeFormRef.current
      ?.querySelector<HTMLElement>("[data-compose-recipient-field]")
      ?.focus();
  }, []);
  const focusSnippetFieldWhenEditableRef = useRef(false);
  const [editorReady, setEditorReady] = useState(false);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [snippetDraft, setSnippetDraft] =
    useState<ComposeSnippetContent | null>(null);
  const [switchingSender, setSwitchingSender] = useState(false);
  const [senderDetailsOpen, setSenderDetailsOpen] = useState(false);
  const senderAddressRef = useRef<HTMLInputElement>(null);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [renamingAttachmentId, setRenamingAttachmentId] = useState<
    string | null
  >(null);
  const attachmentFocusIdRef = useRef<string | null>(null);
  const currentSender =
    senderMailboxes?.find((sender) => sender.id === mailboxId) ??
    senderMailbox ??
    undefined;
  const senderDomain =
    currentSender?.capabilities.canSetSenderName === true
      ? (currentSender.senderDomain ?? null)
      : null;
  let mailboxSenderEmail = fallbackSenderEmail;
  if (currentSender) {
    mailboxSenderEmail = currentSender.emailAddress.startsWith("*@")
      ? undefined
      : currentSender.emailAddress;
  }
  const editableSender =
    currentSender?.capabilities.canSetSenderName === true
      ? resolveMailSender(currentSender)
      : undefined;
  const snippetsQuery = useQuery({
    ...snippetOptions(mailboxId ?? "").list,
    enabled: !!mailboxId && !demoMode,
  });
  const suggestionScope = useRecipientSuggestionScope({
    enabled:
      persistDrafts && !demoMode && !managedDemoMode && !senderUnavailable,
    mailboxId,
    preload: currentSender?.provider === "gmail",
  });
  let snippetStatus: string | undefined;
  if (snippetsQuery.isError) {
    snippetStatus = "Could not load snippets. Reopen the composer to retry.";
  } else if (snippetsQuery.isFetching) {
    snippetStatus = "Loading snippets…";
  }
  const navigate = useNavigate();
  const compose = useComposeDialogController({
    autosavePaused: slashMenuOpen || switchingSender,
    beforeNavigate,
    defaultSenderName: editableSender?.name,
    demoMode,
    editorReady,
    getTextFromHtml: (html) =>
      composeEditorRef.current?.getTextFromHtml(html) ??
      new DOMParser().parseFromString(html, "text/html").body.textContent ??
      "",
    initialDraft,
    initialDraftNeedsSave,
    mailboxId,
    managedDemoMode,
    normalizeHtml: (html) =>
      composeEditorRef.current?.normalizeHtml(html) ?? html,
    onClose,
    onRecipientProblem: focusComposeRecipientField,
    onRestoreUndoneSend,
    onReviewScheduled: (targetMailboxId, scheduledSendId) => {
      void navigate({
        search: {
          mailbox: "sent",
          mailboxId: targetMailboxId,
          query: "",
          scheduledSendId,
          view: "inbox",
        },
        to: "/",
      });
    },
    onSenderAddressMissing: () => {
      setSenderDetailsOpen(true);
    },
    onUnresolvedSnippetFields: (fields) => {
      if (composeEditorRef.current?.focusFirstSnippetField() !== true) {
        focusSnippetFieldWhenEditableRef.current = true;
      }
      toast.error(
        `Fill in ${fields.map(getSnippetFieldLabel).join(", ")} before sending.`
      );
    },
    persistDrafts,
    resolveSnippetBody: (values, mode) =>
      composeEditorRef.current?.resolveSnippetBody(
        values.bodyHtml,
        getSnippetContext(
          currentSender,
          (senderDomain === null ? "" : values.senderAddress.trim()) ||
            mailboxSenderEmail,
          values.senderName,
          values.to
        ),
        mode
      ),
    senderAddressRequired:
      senderDomain !== null && mailboxSenderEmail === undefined,
    senderDomain: currentSender === undefined ? undefined : senderDomain,
  });
  const changeAction = useEffectEvent((next: ComposeDraftState) => {
    void compose.changeComposeAction(next);
  });
  useEffect(() => {
    if (actionDraft) {
      changeAction(actionDraft);
    }
  }, [actionDraft]);
  const {
    state,
    addInlineImageFiles,
    addAttachmentFiles,
    addMessageAttachment,
    removeAttachment,
    renameAttachment,
    handleUserDraftChange,
    closeComposeDialog,
    discardActiveDraft,
    form,
    toggleRecipientVisibility,
  } = compose;
  const chosenSenderAddress = useSelector(form.store, (formState) =>
    formState.values.senderAddress.trim()
  );
  const invalidSenderAddress =
    senderDomain !== null &&
    chosenSenderAddress !== "" &&
    !composeSenderAddressSchema.safeParse(chosenSenderAddress).success;
  const senderEmail =
    (senderDomain === null ? "" : chosenSenderAddress) || mailboxSenderEmail;
  const to = useSelector(form.store, (formState) => formState.values.to);
  const chosenSenderName = useSelector(
    form.store,
    (formState) => formState.values.senderName
  );
  const snippetContext = useMemo(
    () => getSnippetContext(currentSender, senderEmail, chosenSenderName, to),
    [currentSender, senderEmail, chosenSenderName, to]
  );
  const audioRecorder = useAudioRecorder();
  const audioSessionRef = useRef<AbortController | null>(null);
  const transcribeAudioMutation = useMutation({
    mutationFn: async ({
      input,
      signal,
    }: {
      input: RouterInputs["chat"]["transcribeAudio"];
      signal: AbortSignal;
    }) => await rpc.chat.transcribeAudio(input, { signal }),
    mutationKey: [
      ...orpc.chat.transcribeAudio.mutationKey(),
      mailboxId,
      state.draft.localId,
    ],
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
    },
  });
  const [isTranscribingAudio, setIsTranscribingAudio] = useState(false);
  const cancelAudioRecording = audioRecorder.cancel;
  useLayoutEffect(
    () => () => {
      audioSessionRef.current?.abort();
      audioSessionRef.current = null;
      cancelAudioRecording();
      setIsTranscribingAudio(false);
    },
    [cancelAudioRecording, mailboxId, state.draft.localId, state.open]
  );

  const canEditBody =
    state.open &&
    state.draft.saveStatus !== "sending" &&
    state.draft.sendUncertain !== true &&
    !state.isFinishing &&
    !switchingSender &&
    !!mailboxId;
  const openingFocus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (
      document.documentElement.dataset.focusModality === "keyboard" ||
      !window.matchMedia("(pointer: coarse)").matches
    ) {
      openingFocus.current = document.activeElement;
    }
  }, []);
  useLayoutEffect(() => {
    const hasRecipient = form.state.values.to.trim() !== "";
    if (openingReply) {
      if (!editorReady || openingReply.composing) {
        return;
      }
      openingFocus.current = null;
      const field = openingReply.field.current;
      if (field && canEditBody) {
        composeEditorRef.current?.takeReplyInput(field);
      }
      openingReply.finish();
      return;
    }
    if (!openingFocus.current || (hasRecipient && !editorReady)) {
      return;
    }
    const previous = openingFocus.current;
    openingFocus.current = null;
    // The editor mounts asynchronously. Don't override a later click or Tab.
    if (
      !canEditBody ||
      (document.activeElement !== previous &&
        document.activeElement !== document.body) ||
      hasOpenBlockingOverlay()
    ) {
      return;
    }
    if (hasRecipient) {
      composeEditorRef.current?.focus();
    } else {
      focusComposeRecipientField();
    }
  }, [
    canEditBody,
    editorReady,
    focusComposeRecipientField,
    form,
    openingReply,
  ]);

  const focusEditorAfterRestoreRef = useRef(false);
  // The Undo button unmounts once the draft is editable again, so focus returns
  // to the body after the editor has re-enabled itself.
  useEffect(() => {
    if (canEditBody && focusEditorAfterRestoreRef.current) {
      focusEditorAfterRestoreRef.current = false;
      composeEditorRef.current?.focus();
    }
    // A rejected send re-enables the editor after the failure is handled.
    if (canEditBody && focusSnippetFieldWhenEditableRef.current) {
      focusSnippetFieldWhenEditableRef.current = false;
      composeEditorRef.current?.focusFirstSnippetField();
    }
  }, [canEditBody]);
  const audioBusy =
    audioRecorder.isStarting ||
    audioRecorder.isRecording ||
    isTranscribingAudio;
  const missingFiles = state.draft.recoveryMissingFiles ?? [];
  const attachmentBudgetError = getComposeAttachmentBudgetError([
    ...state.draft.attachments,
    ...state.draft.inlineImages,
  ]);
  const canSubmitCompose =
    ((canEditBody &&
      !senderUnavailable &&
      missingFiles.length === 0 &&
      attachmentBudgetError === null) ||
      (state.open &&
        state.draft.sendUncertain === true &&
        state.draft.saveStatus !== "sending" &&
        !state.isFinishing &&
        !switchingSender &&
        !!mailboxId)) &&
    !audioBusy;
  const holding =
    mailFeatures.deferredDelivery &&
    state.draft.holdAttempt === true &&
    state.draft.sendUncertain === true;
  const heldStatus = compose.heldSendQuery.data?.status;
  const heldQueryError = compose.heldSendQuery.isError;
  const canRestoreHeld =
    compose.heldSendQuery.data?.canUndo === true ||
    heldStatus === "failed" ||
    heldStatus === "canceled";
  const showSendButton =
    !holding ||
    heldQueryError ||
    (heldStatus !== "held" &&
      heldStatus !== "preparing" &&
      heldStatus !== "failed");
  const isInline = variant === "inline";
  let sendButtonLabel = state.draft.scheduleAttempt ? "Scheduling…" : "Send";
  if (state.draft.sendUncertain === true) {
    sendButtonLabel = state.draft.scheduleAttempt
      ? "Check schedule"
      : "Check delivery";
  }
  const canSwitchSender =
    !isInline &&
    allowSenderSwitch &&
    !!onSenderSwitch &&
    !!mailboxId &&
    senderMailboxes !== undefined &&
    (currentSender === undefined
      ? senderUnavailable && senderMailboxes.length > 0
      : senderMailboxes.length > 1);
  const [expanded, setExpanded] = useState(false);
  const isForward = state.draft.draftAnchor?.seededBy === "forward";
  const showSubject = !isInline || expanded || isForward;
  const [showQuotedContent, setShowQuotedContent] = useState(false);
  const hasQuotedContent =
    isInline &&
    (state.draft.draftAnchor?.seededBy === "reply" ||
      state.draft.draftAnchor?.seededBy === "reply-all") &&
    state.draft.bodyHtml.includes("data-compose-quote");

  const [attachmentPreview, setAttachmentPreview] = useState<{
    fileName: string;
    loadFile: (signal: AbortSignal) => Promise<File>;
  } | null>(null);
  const openComposeAttachment = (
    attachment: ComposeDraftState["attachments"][number]
  ) => {
    if (mailboxId) {
      setAttachmentPreview({
        fileName: attachment.name,
        loadFile: async (signal) => {
          const loaded = await loadComposeRuntimeFile(
            attachment,
            mailboxId,
            state.draft.messageId,
            signal
          );
          return loaded.file;
        },
      });
    }
  };

  const handleSenderChange = async (nextMailboxId: string | null) => {
    if (
      !nextMailboxId ||
      nextMailboxId === mailboxId ||
      senderMailboxes?.some((sender) => sender.id === nextMailboxId) !== true ||
      switchingSender
    ) {
      return;
    }
    setSwitchingSender(true);
    let prepared: PreparedComposeSenderSwitch | null = null;
    let senderTransferred = false;
    try {
      const drafts = await compose.prepareSenderSwitch(senderUnavailable);
      if (drafts) {
        prepared = drafts;
        compose.allowSenderRouteChange(nextMailboxId);
        senderTransferred =
          (await onSenderSwitch?.(
            nextMailboxId,
            drafts.currentDraft,
            drafts.transferDraft,
            hasComposeDraftContent(drafts.transferDraft),
            drafts
          )) === true;
      }
    } catch (error) {
      toastError(error, {
        boundary: "compose-switch-sender",
        fallback: "Could not change the sending address. Please try again.",
      });
    } finally {
      if (!senderTransferred) {
        if (prepared) {
          clearComposeDraftRuntimeFiles(prepared.transferDraft);
        }
        setSwitchingSender(false);
      }
      prepared?.release();
      compose.clearSenderRouteChange();
    }
  };

  const handleRecordingStart = () => {
    if (!canEditBody || audioBusy) {
      return;
    }

    audioSessionRef.current?.abort();
    const session = new AbortController();
    audioSessionRef.current = session;
    void (async () => {
      try {
        await audioRecorder.start();
      } catch (error) {
        if (mountedRef.current && !session.signal.aborted) {
          toastError(error, { boundary: "compose-microphone" });
        }
        if (audioSessionRef.current === session) {
          audioSessionRef.current = null;
        }
      }
    })();
  };

  const handleRecordingCancel = () => {
    audioSessionRef.current?.abort();
    audioSessionRef.current = null;
    audioRecorder.cancel();
    setIsTranscribingAudio(false);
  };

  const handleRecordingStop = () => {
    const session = audioSessionRef.current;
    if (session === null || !audioRecorder.isRecording || isTranscribingAudio) {
      return;
    }
    setIsTranscribingAudio(true);
    void (async () => {
      try {
        const clip = await audioRecorder.stop();
        if (!mountedRef.current || session.signal.aborted) {
          return;
        }
        const recording = await prepareTranscriptionRecording(clip);
        if (!mountedRef.current || session.signal.aborted) {
          return;
        }
        if (mailboxId === null || mailboxId === undefined || mailboxId === "") {
          compose.setActiveDraftError("Select a mailbox before transcribing.");
          return;
        }

        const result = await transcribeAudioMutation.mutateAsync({
          input: { ...recording, mailboxId, mode: "email" },
          signal: session.signal,
        });
        if (!mountedRef.current || session.signal.aborted) {
          return;
        }
        if (
          composeEditorRef.current?.insertAuthoredHtml(
            textToComposeBodyHtml(result.text)
          ) !== true
        ) {
          throw new Error("The composer could not insert the transcription.");
        }
      } catch (error) {
        if (!mountedRef.current || session.signal.aborted) {
          return;
        }
        toastError(error, {
          boundary: "compose-transcription",
          fallback: "Could not transcribe recording. Please try again.",
        });
        compose.setActiveDraftError(
          "Could not transcribe recording. Please try again."
        );
      } finally {
        if (audioSessionRef.current === session) {
          audioSessionRef.current = null;
          if (mountedRef.current) {
            setIsTranscribingAudio(false);
          }
        }
      }
    })();
  };

  const finishRecording = useEffectEvent(handleRecordingStop);
  useEffect(() => {
    const timer = audioRecorder.isRecording
      ? window.setTimeout(() => {
          finishRecording();
        }, MAX_TRANSCRIPTION_AUDIO_DURATION_MS - 500)
      : undefined;
    return () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [audioRecorder.isRecording]);

  useHotkey(
    "Mod+Enter",
    (event) => {
      if (
        event.defaultPrevented ||
        hasOpenBlockingOverlay() ||
        document.querySelector('[role="listbox"][id^="compose-commands-"]')
      ) {
        return;
      }
      const { target } = event;
      if (
        target instanceof Element &&
        !target.closest("[data-compose-surface]")
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (state.draft.sendUncertain === true) {
        void compose.checkSendDelivery();
      } else {
        void form.handleSubmit();
      }
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: canSubmitCompose && showSendButton,
      ignoreInputs: false,
    }
  );

  useHotkey(
    "Escape",
    (event) => {
      // ProseMirror prevents plain Escape even when it has no command to run.
      const fromBody =
        event.target instanceof Element &&
        event.target.closest("[data-compose-surface] [data-compose-body]") !==
          null;
      if (
        (event.defaultPrevented && !fromBody) ||
        hasOpenBlockingOverlay() ||
        document.querySelector('[role="listbox"][id^="compose-commands-"]') ||
        snippetDraft !== null ||
        switchingSender
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void closeComposeDialog();
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: state.draft.saveStatus !== "sending" && !switchingSender,
      ignoreInputs: false,
    }
  );

  const saveStatus =
    persistDrafts && state.draft.assistantUnsaved !== true
      ? state.draft.saveStatus
      : undefined;
  const closeDisabled =
    !state.open ||
    state.isFinishing ||
    state.draft.saveStatus === "sending" ||
    switchingSender;
  const discardLabel = state.draft.draftId ? "Discard draft" : "Discard";
  const discardDisabled = closeDisabled || state.draft.sendUncertain === true;
  const discardButton = (
    <AlertDialog>
      <IconButtonTooltip label={discardLabel}>
        <AlertDialogTrigger
          aria-label={discardLabel}
          disabled={discardDisabled}
          render={<Button size="icon-sm" type="button" variant="destructive" />}
        >
          <Icon icon={Delete02Icon} />
        </AlertDialogTrigger>
      </IconButtonTooltip>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard this draft?</AlertDialogTitle>
          <AlertDialogDescription>
            This will delete the draft and its attachments.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCloseButton>Keep editing</AlertDialogCloseButton>
          <AlertDialogCloseButton
            disabled={discardDisabled}
            onClick={() => {
              void discardActiveDraft();
            }}
            variant="destructive"
          >
            Discard draft
          </AlertDialogCloseButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  const expandLabel = `${expanded ? "Collapse" : "Expand"} ${isForward ? "forward" : "reply"}`;
  const replyActions = isInline ? (
    <div className="flex items-center gap-0.5">
      <div className="hidden @xs:block">
        <ComposeSaveStatus saveStatus={saveStatus} />
      </div>
      <IconButtonTooltip label={expandLabel}>
        <Button
          aria-expanded={expanded}
          aria-label={expandLabel}
          onClick={() => {
            setExpanded(!expanded);
          }}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <Icon icon={expanded ? ArrowShrinkIcon : ArrowExpandDiagonalIcon} />
        </Button>
      </IconButtonTooltip>
      {discardButton}
    </div>
  ) : null;
  const followUp = mailFeatures.deferredDelivery ? (
    <form.Subscribe selector={(formState) => formState.values.subject}>
      {(subject) => (
        <ComposeFollowUp
          value={state.draft.followUpReminder}
          subject={subject}
          disabled={!canEditBody || demoMode || managedDemoMode}
          onChange={compose.handleFollowUpReminderChange}
        />
      )}
    </form.Subscribe>
  ) : null;
  const splitSend =
    mailFeatures.deferredDelivery &&
    showSendButton &&
    state.draft.sendUncertain !== true;

  return (
    <>
      {attachmentPreview && (
        <ComposeAttachmentPreview
          {...attachmentPreview}
          onClose={() => {
            setAttachmentPreview(null);
          }}
        />
      )}
      {isInline ? null : (
        <ComposeWorkspaceHeader
          closeAction={{
            disabled: closeDisabled,
            label: "Close composer",
            onClick: () => {
              void closeComposeDialog();
            },
          }}
          onOpenSidebar={onOpenSidebar}
          saveStatus={saveStatus}
        >
          <DropdownMenu>
            <IconButtonTooltip label="Message options">
              <DropdownMenuTrigger
                aria-label="Message options"
                render={<Button size="icon-sm" type="button" variant="ghost" />}
              >
                <Icon icon={MoreHorizontalIcon} />
              </DropdownMenuTrigger>
            </IconButtonTooltip>
            <DropdownMenuContent align="end" size="compact">
              {persistDrafts ? (
                <DropdownMenuItem
                  disabled={!canEditBody || senderUnavailable || audioBusy}
                  onSelect={() => {
                    void compose.saveDraft();
                  }}
                >
                  Save draft
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                disabled={!canEditBody}
                onSelect={() => attachmentInputRef.current?.click()}
              >
                Attach files
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {discardButton}
        </ComposeWorkspaceHeader>
      )}
      {isInline && state.draft.assistantUnsaved === true ? (
        <p className="mb-3 text-caption text-muted-fg">
          Review and edit before sending.
        </p>
      ) : null}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the form only blocks implicit submission from its own fields; it never becomes a keyboard target. */}
      <form
        action={async () => {
          if (canSubmitCompose) {
            await form.handleSubmit();
          }
        }}
        className={cn("flex min-h-0 flex-col", className, {
          "h-full flex-1": !isInline,
          "w-full": isInline,
        })}
        data-compose-surface
        ref={composeFormRef}
        onDragEnterCapture={(event) => {
          if (
            event.dataTransfer.types.includes("Files") ||
            event.dataTransfer.types.includes(MESSAGE_ATTACHMENT_DRAG_TYPE)
          ) {
            dragDepthRef.current += 1;
            setIsDraggingFiles(true);
          }
        }}
        onDragLeaveCapture={(event) => {
          if (
            event.dataTransfer.types.includes("Files") ||
            event.dataTransfer.types.includes(MESSAGE_ATTACHMENT_DRAG_TYPE)
          ) {
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) {
              setIsDraggingFiles(false);
            }
          }
        }}
        onDragOverCapture={(event) => {
          if (
            event.dataTransfer.types.includes("Files") ||
            event.dataTransfer.types.includes(MESSAGE_ATTACHMENT_DRAG_TYPE)
          ) {
            event.preventDefault();
            event.dataTransfer.dropEffect = canEditBody ? "copy" : "none";
          }
        }}
        onDropCapture={(event) => {
          if (
            !event.dataTransfer.types.includes("Files") &&
            !event.dataTransfer.types.includes(MESSAGE_ATTACHMENT_DRAG_TYPE)
          ) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          dragDepthRef.current = 0;
          setIsDraggingFiles(false);
          if (canEditBody) {
            if (
              event.dataTransfer.types.includes(MESSAGE_ATTACHMENT_DRAG_TYPE)
            ) {
              const source = readMessageAttachmentDrop(
                event.dataTransfer,
                mailboxId
              );
              if (source) {
                addMessageAttachment(source.attachment, source.messageId);
              }
            } else {
              addAttachmentFiles([...event.dataTransfer.files]);
            }
          }
        }}
        onKeyDown={(event) => {
          // Safari may clear isComposing before the IME confirmation key event.
          // oxlint-disable-next-line typescript/no-deprecated
          if (event.nativeEvent.isComposing || event.keyCode === 229) {
            return;
          }
          // Enter in a single-line field would implicitly submit the form and
          // send an unfinished message. The send button and shortcut still send.
          if (
            event.key === "Enter" &&
            !event.ctrlKey &&
            !event.metaKey &&
            event.target instanceof HTMLInputElement &&
            event.target.form === event.currentTarget
          ) {
            event.preventDefault();
          }
        }}
      >
        <input
          aria-label="Choose attachments"
          className="hidden"
          disabled={!canEditBody}
          multiple
          onChange={(event) => {
            addAttachmentFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = "";
          }}
          ref={attachmentInputRef}
          type="file"
        />
        <ComposerFrame layout={isInline ? "inline" : "default"}>
          <p className="sr-only">
            {getDraftStatusMessage(compose.state.draft, persistDrafts)}
            {senderEmail ? `, sending from ${senderEmail}` : ""}
          </p>

          <form.Field name="bodyHtml">
            {(field) => (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {/* Keep Undo within the same quoted message and reply/forward mode. */}
                <ComposeEditor
                  key={JSON.stringify([
                    state.draft.draftAnchor?.sourceMessageId,
                    isForward,
                  ])}
                  density={isInline ? "compact" : "comfortable"}
                  disabled={!canEditBody}
                  snippetContext={snippetContext}
                  html={field.state.value}
                  quotedContentHidden={hasQuotedContent && !showQuotedContent}
                  onBlur={() => {
                    field.handleBlur();
                  }}
                  onChange={({ html, text }) => {
                    if (
                      text !== form.state.values.bodyText ||
                      normalizeComposeBodyHtml(html) !==
                        normalizeComposeBodyHtml(field.state.value)
                    ) {
                      handleUserDraftChange();
                    }
                    field.handleChange(html);
                    form.setFieldValue("bodyText", text);
                  }}
                  onInlineImageFiles={addInlineImageFiles}
                  onReadyChange={setEditorReady}
                  onSlashMenuOpenChange={setSlashMenuOpen}
                  snippets={snippetsQuery.data?.snippets}
                  snippetStatus={snippetStatus}
                  onCreateSnippet={
                    mailboxId && !demoMode ? setSnippetDraft : undefined
                  }
                  onManageSnippets={
                    onManageSnippets
                      ? () => {
                          void closeComposeDialog(onManageSnippets);
                        }
                      : undefined
                  }
                  onRecordingStart={handleRecordingStart}
                  onRecordingStop={handleRecordingStop}
                  onRecordingCancel={handleRecordingCancel}
                  recording={audioRecorder.isRecording}
                  recordingAnalyser={audioRecorder.analyser}
                  recordingStarting={audioRecorder.isStarting}
                  recordingSupported={audioRecorder.isSupported}
                  ref={composeEditorRef}
                  transcribing={isTranscribingAudio}
                >
                  <ComposerEditorFrame className="@container">
                    <div
                      className={cn("min-h-0", {
                        "flex flex-1 flex-col overflow-y-auto": !isInline,
                      })}
                    >
                      <ComposerFieldGroup>
                        {canSwitchSender || editableSender ? (
                          <form.Field name="senderName">
                            {(senderField) => {
                              const [error] = senderField.state.meta.errors;
                              const senderName = editableSender
                                ? senderField.state.value.trim() ||
                                  editableSender.name
                                : "";
                              const senderDetailsDisabled =
                                !canEditBody ||
                                audioBusy ||
                                state.draft.saveStatus === "saving";
                              return (
                                <ComposerFieldRow
                                  error={
                                    senderDetailsOpen
                                      ? undefined
                                      : error?.message
                                  }
                                  label="From"
                                  trailing={replyActions}
                                >
                                  <div className="flex min-w-0 flex-1 items-center">
                                    <Popover
                                      onOpenChange={setSenderDetailsOpen}
                                      open={senderDetailsOpen}
                                    >
                                      <PopoverTrigger
                                        disabled={senderDetailsDisabled}
                                        render={
                                          <Button
                                            className="-ms-2.5 max-w-full min-w-0 shrink justify-start"
                                            chrome="inset"
                                            size="sm"
                                            variant="ghost"
                                          />
                                        }
                                      >
                                        <span className="sr-only">
                                          Edit sender,{" "}
                                        </span>
                                        <SenderIdentity
                                          address={
                                            senderEmail ??
                                            "Choose a sending address"
                                          }
                                          name={
                                            senderName ||
                                            currentSender?.displayName ||
                                            undefined
                                          }
                                        />
                                        <Icon
                                          aria-hidden
                                          icon={ArrowDown01Icon}
                                        />
                                      </PopoverTrigger>
                                      <PopoverContent
                                        align={
                                          canSwitchSender ||
                                          senderDomain !== null
                                            ? "start"
                                            : "end"
                                        }
                                        aria-label={
                                          canSwitchSender ||
                                          senderDomain !== null
                                            ? "Edit sender"
                                            : "Edit sender name"
                                        }
                                        initialFocus={
                                          senderDomain === null
                                            ? undefined
                                            : senderAddressRef
                                        }
                                        size="sm"
                                      >
                                        <div className="flex flex-col gap-4">
                                          {canSwitchSender ? (
                                            <Field>
                                              <FieldLabel>Mailbox</FieldLabel>
                                              <Select
                                                items={[
                                                  ...(senderMailboxes?.map(
                                                    (sender) => ({
                                                      label: sender.displayName
                                                        ? `${sender.displayName}, ${sender.emailAddress}`
                                                        : sender.emailAddress,
                                                      value: sender.id,
                                                    })
                                                  ) ?? []),
                                                  ...(currentSender ===
                                                    undefined && mailboxId
                                                    ? [
                                                        {
                                                          label: `${senderEmail ?? "Account"} (unavailable)`,
                                                          value: mailboxId,
                                                        },
                                                      ]
                                                    : []),
                                                ]}
                                                onValueChange={(
                                                  nextMailboxId
                                                ) => {
                                                  void handleSenderChange(
                                                    nextMailboxId
                                                  );
                                                }}
                                                value={mailboxId}
                                              >
                                                <SelectTrigger
                                                  aria-label="Mailbox"
                                                  className="w-full"
                                                  disabled={
                                                    senderDetailsDisabled
                                                  }
                                                  pending={switchingSender}
                                                >
                                                  <SelectValue>
                                                    {currentSender?.displayName ||
                                                      currentSender?.emailAddress ||
                                                      senderEmail ||
                                                      "Choose a mailbox"}
                                                  </SelectValue>
                                                </SelectTrigger>
                                                <SelectContent
                                                  align="start"
                                                  className="max-w-(--available-width)"
                                                >
                                                  <SelectGroup>
                                                    {currentSender ===
                                                      undefined && mailboxId ? (
                                                      <SelectItem
                                                        value={mailboxId}
                                                      >
                                                        {senderEmail ??
                                                          "Account"}{" "}
                                                        (unavailable)
                                                      </SelectItem>
                                                    ) : null}
                                                    {senderMailboxes?.map(
                                                      (sender) => (
                                                        <SelectItem
                                                          key={sender.id}
                                                          value={sender.id}
                                                        >
                                                          <SenderIdentity
                                                            address={
                                                              sender.emailAddress
                                                            }
                                                            stacked
                                                            name={sender.displayName?.trim()}
                                                          />
                                                        </SelectItem>
                                                      )
                                                    )}
                                                  </SelectGroup>
                                                </SelectContent>
                                              </Select>
                                            </Field>
                                          ) : null}
                                          {senderDomain === null ? null : (
                                            <form.Field name="senderAddress">
                                              {(addressField) => (
                                                <Field
                                                  invalid={
                                                    addressField.state.meta
                                                      .isTouched &&
                                                    invalidSenderAddress
                                                  }
                                                >
                                                  <FieldLabel htmlFor="compose-sender-address">
                                                    From address
                                                  </FieldLabel>
                                                  <InputGroup>
                                                    <TextFieldInput
                                                      chrome="attached"
                                                      disabled={!canEditBody}
                                                      id="compose-sender-address"
                                                      onBlur={
                                                        addressField.handleBlur
                                                      }
                                                      onChange={(event) => {
                                                        const localPart =
                                                          event.currentTarget.value
                                                            .split("@")[0]
                                                            ?.replaceAll(
                                                              /[*\s]/gu,
                                                              ""
                                                            ) ?? "";
                                                        handleUserDraftChange();
                                                        addressField.handleChange(
                                                          localPart === ""
                                                            ? ""
                                                            : `${localPart}@${senderDomain}`
                                                        );
                                                      }}
                                                      onKeyDown={(event) => {
                                                        if (
                                                          event.key === "Enter"
                                                        ) {
                                                          event.preventDefault();
                                                          addressField.handleBlur();
                                                          if (
                                                            !invalidSenderAddress
                                                          ) {
                                                            setSenderDetailsOpen(
                                                              false
                                                            );
                                                          }
                                                        }
                                                      }}
                                                      placeholder={
                                                        mailboxSenderEmail?.split(
                                                          "@"
                                                        )[0] ?? "hello"
                                                      }
                                                      ref={senderAddressRef}
                                                      value={addressField.state.value.replace(
                                                        /@[^@]*$/u,
                                                        ""
                                                      )}
                                                    />
                                                    <InputAddon>
                                                      @{senderDomain}
                                                    </InputAddon>
                                                  </InputGroup>
                                                  <FieldError>
                                                    Enter a valid From address.
                                                  </FieldError>
                                                </Field>
                                              )}
                                            </form.Field>
                                          )}
                                          {editableSender ? (
                                            <Field invalid={!!error}>
                                              <FieldLabel>
                                                Sender name
                                              </FieldLabel>
                                              <FieldControl
                                                aria-invalid={!!error}
                                                disabled={!canEditBody}
                                                onBlur={senderField.handleBlur}
                                                onChange={(event) => {
                                                  handleUserDraftChange();
                                                  senderField.handleChange(
                                                    event.currentTarget.value
                                                  );
                                                }}
                                                onKeyDown={(event) => {
                                                  if (event.key === "Enter") {
                                                    event.preventDefault();
                                                    if (
                                                      !error &&
                                                      !invalidSenderAddress
                                                    ) {
                                                      setSenderDetailsOpen(
                                                        false
                                                      );
                                                    }
                                                  }
                                                }}
                                                placeholder={
                                                  editableSender.name
                                                }
                                                value={senderField.state.value}
                                              />
                                              {error ? (
                                                <FieldError>
                                                  {error.message}
                                                </FieldError>
                                              ) : null}
                                            </Field>
                                          ) : null}
                                          <ActionFooter>
                                            <PopoverClose
                                              disabled={
                                                !!error || invalidSenderAddress
                                              }
                                              render={<Button />}
                                            >
                                              Save
                                            </PopoverClose>
                                          </ActionFooter>
                                        </div>
                                      </PopoverContent>
                                    </Popover>
                                  </div>
                                </ComposerFieldRow>
                              );
                            }}
                          </form.Field>
                        ) : (
                          <ComposerFieldRow
                            label="From"
                            trailing={replyActions}
                          >
                            <div className="min-w-0 flex-1">
                              <SenderIdentity
                                address={senderEmail ?? "No sending address"}
                                name={currentSender?.displayName ?? undefined}
                              />
                            </div>
                          </ComposerFieldRow>
                        )}
                        <ComposeRecipientField
                          handleUserDraftChange={handleUserDraftChange}
                          data-compose-recipient-field
                          disabled={!canEditBody}
                          form={form}
                          inline={isInline}
                          label="To"
                          name="to"
                          placeholder="Add recipients"
                          suggestionScope={suggestionScope}
                          trailing={
                            <div className="flex shrink-0 items-center">
                              <Button
                                chrome="toolbar"
                                focusRing="inset"
                                aria-controls="compose-cc-field"
                                aria-expanded={state.showCc}
                                aria-pressed={state.showCc}
                                onClick={() => {
                                  toggleRecipientVisibility("cc");
                                }}
                                type="button"
                                size="xs"
                                variant={state.showCc ? "secondary" : "ghost"}
                              >
                                Cc
                              </Button>
                              <Button
                                chrome="toolbar"
                                focusRing="inset"
                                aria-controls="compose-bcc-field"
                                aria-expanded={state.showBcc}
                                aria-pressed={state.showBcc}
                                onClick={() => {
                                  toggleRecipientVisibility("bcc");
                                }}
                                type="button"
                                size="xs"
                                variant={state.showBcc ? "secondary" : "ghost"}
                              >
                                Bcc
                              </Button>
                            </div>
                          }
                        />
                        <LazyMotion features={domAnimation} strict>
                          <AnimatePresence initial={false}>
                            {state.showCc ? (
                              <MailLayoutRegion
                                id="compose-cc-field"
                                key="compose-cc"
                              >
                                <ComposeRecipientField
                                  handleUserDraftChange={handleUserDraftChange}
                                  disabled={!canEditBody}
                                  form={form}
                                  label="Cc"
                                  name="cc"
                                  suggestionScope={suggestionScope}
                                />
                              </MailLayoutRegion>
                            ) : null}
                            {state.showBcc ? (
                              <MailLayoutRegion
                                id="compose-bcc-field"
                                key="compose-bcc"
                              >
                                <ComposeRecipientField
                                  handleUserDraftChange={handleUserDraftChange}
                                  disabled={!canEditBody}
                                  form={form}
                                  label="Bcc"
                                  name="bcc"
                                  suggestionScope={suggestionScope}
                                />
                              </MailLayoutRegion>
                            ) : null}
                            {showSubject ? (
                              <MailLayoutRegion key="compose-subject">
                                <ComposeFormField
                                  handleUserDraftChange={handleUserDraftChange}
                                  disabled={!canEditBody}
                                  form={form}
                                  label="Subject"
                                  name="subject"
                                  placeholder="Add a subject"
                                />
                              </MailLayoutRegion>
                            ) : null}
                          </AnimatePresence>
                        </LazyMotion>
                      </ComposerFieldGroup>

                      <ComposeEditorBody
                        chrome="message"
                        className={cn({
                          "[&_.ProseMirror>[data-compose-quote]]:hidden":
                            hasQuotedContent && !showQuotedContent,
                          grow: !isInline && !state.draft.attachments.length,
                          "min-h-64": expanded,
                          "shrink-0": !isInline,
                        })}
                        invalid={field.state.meta.errors.length > 0}
                      />

                      <LazyMotion features={domAnimation} strict>
                        <AnimatePresence initial={false}>
                          {isDraggingFiles ? (
                            <m.output
                              {...getAppPresenceMotion({
                                distance: 4,
                                reducedMotion,
                              })}
                              className="mx-4 rounded-lg border border-dashed border-primary bg-primary/5 p-3 text-body-sm text-fg"
                              exit={
                                reducedMotion === true
                                  ? { opacity: 0 }
                                  : {
                                      opacity: 0,
                                      transform: "translate3d(0, 4px, 0)",
                                    }
                              }
                              key="attachment-drop-hint"
                              transition={{
                                duration: appMotionDuration.feedback,
                                ease: appEaseOut,
                              }}
                            >
                              {canEditBody
                                ? "Drop files to attach"
                                : "Wait for this message to finish"}
                            </m.output>
                          ) : null}
                        </AnimatePresence>
                      </LazyMotion>
                      <LazyMotion features={domAnimation} strict>
                        <AnimatePresence initial={false}>
                          {state.draft.attachments.length > 0 ? (
                            <MailLayoutRegion key="attachments">
                              {" "}
                              <ul
                                aria-label="Attachments"
                                className={cn(
                                  "flex shrink-0 flex-wrap gap-3 pb-2",
                                  {
                                    "px-4": isInline,
                                  }
                                )}
                              >
                                {state.draft.attachments.map((attachment) => (
                                  <li
                                    className="max-w-full min-w-0"
                                    key={attachment.id}
                                  >
                                    {renamingAttachmentId === attachment.id &&
                                    canEditBody ? (
                                      <AttachmentNameField
                                        attachment={attachment}
                                        onFinish={(returnFocus) => {
                                          attachmentFocusIdRef.current =
                                            returnFocus ? attachment.id : null;
                                          setRenamingAttachmentId(null);
                                        }}
                                        onSave={renameAttachment}
                                      />
                                    ) : (
                                      <DropdownMenu>
                                        <DropdownMenuTrigger
                                          ref={(
                                            trigger: HTMLElement | null
                                          ) => {
                                            if (
                                              trigger &&
                                              attachmentFocusIdRef.current ===
                                                attachment.id
                                            ) {
                                              attachmentFocusIdRef.current =
                                                null;
                                              trigger.focus({
                                                preventScroll: true,
                                              });
                                            }
                                          }}
                                          render={
                                            <Button
                                              className="max-w-full min-w-0"
                                              size="text"
                                              type="button"
                                              variant="ghost"
                                            />
                                          }
                                        >
                                          <span className="grid h-10 w-8 shrink-0 place-items-center rounded-xs bg-detail">
                                            <Icon
                                              aria-hidden
                                              icon={File01Icon}
                                            />
                                          </span>
                                          <span className="flex min-w-0 flex-col items-start">
                                            <Text
                                              as="span"
                                              className="max-w-full"
                                              size="caption"
                                              truncate
                                            >
                                              {attachment.name}
                                            </Text>
                                            <Text
                                              as="span"
                                              size="micro"
                                              tone="muted"
                                            >
                                              {[
                                                attachment.name.includes(".") &&
                                                  attachment.name
                                                    .split(".")
                                                    .at(-1)
                                                    ?.toUpperCase(),
                                                formatAttachmentSize(
                                                  attachment.size
                                                ),
                                              ]
                                                .filter(Boolean)
                                                .join(", ")}
                                            </Text>
                                          </span>
                                          <Icon
                                            aria-hidden
                                            icon={MoreHorizontalIcon}
                                          />
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent
                                          align="start"
                                          finalFocus={() =>
                                            attachmentFocusIdRef.current !==
                                            attachment.id
                                          }
                                          size="compact"
                                        >
                                          <DropdownMenuItem
                                            onSelect={() => {
                                              openComposeAttachment(attachment);
                                            }}
                                          >
                                            Preview attachment
                                          </DropdownMenuItem>
                                          <DropdownMenuItem
                                            disabled={!canEditBody}
                                            onSelect={() => {
                                              // The field replaces the trigger. Keep the menu from restoring an older focus target.
                                              attachmentFocusIdRef.current =
                                                attachment.id;
                                              setRenamingAttachmentId(
                                                attachment.id
                                              );
                                            }}
                                          >
                                            Rename
                                          </DropdownMenuItem>
                                          <DropdownMenuItem
                                            disabled={!canEditBody}
                                            onSelect={() => {
                                              removeAttachment(attachment.id);
                                            }}
                                            tone="destructive"
                                          >
                                            Remove
                                          </DropdownMenuItem>
                                        </DropdownMenuContent>
                                      </DropdownMenu>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </MailLayoutRegion>
                          ) : null}
                        </AnimatePresence>
                      </LazyMotion>
                    </div>
                    <ComposeEditorToolbar
                      chrome="message"
                      leading={
                        <IconButtonTooltip label="Attach files">
                          <ToolbarButton
                            aria-label="Attach files"
                            disabled={!canEditBody}
                            onClick={() => attachmentInputRef.current?.click()}
                            size="icon-sm"
                            type="button"
                          >
                            <Icon icon={Attachment01Icon} />
                          </ToolbarButton>
                        </IconButtonTooltip>
                      }
                      more={
                        <>
                          <form.Subscribe
                            selector={(formState) => formState.values}
                          >
                            {(values) => {
                              if (
                                !mailboxId ||
                                !userId ||
                                !senderEmail ||
                                !state.draft.replyContext
                              ) {
                                return null;
                              }
                              const target: MeetingReplyTarget = {
                                localId: state.draft.localId,
                                mailboxId,
                                recipients: {
                                  bcc: values.bcc,
                                  cc: values.cc,
                                  to: values.to,
                                },
                                replyContext: state.draft.replyContext,
                                senderEmail,
                                sourceMessageId:
                                  state.draft.draftAnchor?.sourceMessageId ??
                                  null,
                              };
                              return (
                                <ComposeMeetingProposal
                                  disabled={
                                    !canEditBody ||
                                    audioBusy ||
                                    switchingSender ||
                                    senderUnavailable ||
                                    demoMode ||
                                    managedDemoMode
                                  }
                                  onInsert={({ target: captured, text }) => {
                                    const current: MeetingReplyTarget = {
                                      ...target,
                                      recipients: {
                                        bcc: form.state.values.bcc,
                                        cc: form.state.values.cc,
                                        to: form.state.values.to,
                                      },
                                    };
                                    if (
                                      !mountedRef.current ||
                                      !state.open ||
                                      state.isFinishing ||
                                      !canEditBody ||
                                      audioBusy ||
                                      switchingSender ||
                                      senderUnavailable ||
                                      JSON.stringify(captured) !==
                                        JSON.stringify(current)
                                    ) {
                                      return false;
                                    }
                                    return (
                                      composeEditorRef.current?.insertAuthoredHtml(
                                        textToComposeBodyHtml(text)
                                      ) ?? false
                                    );
                                  }}
                                  target={target}
                                  title={values.subject}
                                  userId={userId}
                                />
                              );
                            }}
                          </form.Subscribe>
                          {state.draft.followUpReminder ? null : followUp}
                          {hasQuotedContent ? (
                            <IconButtonTooltip
                              label={
                                showQuotedContent
                                  ? "Hide quoted message"
                                  : "Show quoted message"
                              }
                            >
                              <ToolbarButton
                                aria-expanded={showQuotedContent}
                                aria-label={
                                  showQuotedContent
                                    ? "Hide quoted message"
                                    : "Show quoted message"
                                }
                                onClick={() => {
                                  setShowQuotedContent((current) => !current);
                                }}
                                size="icon"
                                type="button"
                                variant={
                                  showQuotedContent ? "selected" : "default"
                                }
                              >
                                <Icon aria-hidden icon={MoreHorizontalIcon} />
                              </ToolbarButton>
                            </IconButtonTooltip>
                          ) : null}

                          {isInline ? (
                            <IconButtonTooltip label="Close composer">
                              <ToolbarButton
                                aria-label="Close composer"
                                disabled={closeDisabled}
                                onClick={() => {
                                  void closeComposeDialog();
                                }}
                                size="icon"
                                type="button"
                              >
                                <Icon icon={Cancel01Icon} />
                              </ToolbarButton>
                            </IconButtonTooltip>
                          ) : null}
                        </>
                      }
                      trailing={
                        <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
                          {state.draft.followUpReminder ? followUp : null}
                          {state.draft.assistantUnsaved === true &&
                          state.draft.sendUncertain !== true ? (
                            <ToolbarButton
                              disabled={
                                !canEditBody || senderUnavailable || audioBusy
                              }
                              onClick={() => {
                                void compose.saveDraft();
                              }}
                              type="button"
                            >
                              Save draft
                            </ToolbarButton>
                          ) : null}
                          {holding && canRestoreHeld ? (
                            <ToolbarButton
                              disabled={state.isFinishing}
                              onClick={() => {
                                focusEditorAfterRestoreRef.current = true;
                                void compose.restoreHeldMessage();
                              }}
                              type="button"
                              variant="primary"
                            >
                              {heldStatus === "failed" ||
                              heldStatus === "canceled"
                                ? "Return to draft"
                                : "Undo send"}
                            </ToolbarButton>
                          ) : null}
                          {showSendButton ? (
                            <>
                              <ShortcutHint
                                className="ms-2 me-1 hidden @sm:inline-flex"
                                shortcutId="compose-send"
                              />
                              <div className="flex items-center">
                                <ToolbarButton
                                  segment={splitSend ? "start" : undefined}
                                  disabled={!canSubmitCompose}
                                  onClick={
                                    state.draft.sendUncertain === true
                                      ? () => {
                                          void compose.checkSendDelivery();
                                        }
                                      : undefined
                                  }
                                  type={
                                    state.draft.sendUncertain === true
                                      ? "button"
                                      : "submit"
                                  }
                                  variant={
                                    holding && canRestoreHeld
                                      ? "default"
                                      : "primary"
                                  }
                                >
                                  {state.draft.saveStatus === "sending" ? (
                                    <Icon
                                      animation="spin"
                                      icon={Loading03Icon}
                                    />
                                  ) : null}
                                  {sendButtonLabel}
                                </ToolbarButton>
                                {splitSend ? (
                                  <ComposeScheduleSend
                                    disabled={
                                      !canEditBody ||
                                      (senderUnavailable ?? false) ||
                                      audioBusy
                                    }
                                    onSchedule={compose.handleScheduleMessage}
                                    pending={
                                      state.draft.saveStatus === "sending"
                                    }
                                    preview={demoMode || managedDemoMode}
                                  />
                                ) : null}
                              </div>
                            </>
                          ) : null}
                        </div>
                      }
                    />
                  </ComposerEditorFrame>

                  {field.state.meta.errors.map((error) => (
                    <FieldError
                      key={error?.message ?? "An unknown error occurred."}
                    >
                      {error?.message ?? "An unknown error occurred."}
                    </FieldError>
                  ))}
                </ComposeEditor>
              </div>
            )}
          </form.Field>

          {holding ? (
            <HeldSendNotice
              held={compose.heldSendQuery.data}
              isError={heldQueryError}
            />
          ) : null}
          {senderUnavailable ? (
            <Text as="div" role="alert" tone="destructive">
              This sending address is no longer available. You can keep editing,
              but sending is disabled.
            </Text>
          ) : null}
          {attachmentBudgetError || state.draft.errorMessage ? (
            <Text
              as="div"
              aria-live="polite"
              className="flex min-w-0 shrink-0 items-start"
              role="alert"
              tone="destructive"
            >
              <Icon className="mt-0.5 mr-2" icon={AlertCircleIcon} />
              <span className="min-w-0 wrap-break-word">
                {attachmentBudgetError ?? state.draft.errorMessage}
                {missingFiles.length > 0 && canEditBody ? (
                  <Button
                    onClick={compose.handleRemoveMissingFiles}
                    size="sm"
                    type="button"
                    variant="destructive"
                  >
                    Remove missing files
                  </Button>
                ) : null}
                {compose.canSaveDraftCopy ? (
                  <Button
                    disabled={state.isFinishing}
                    onClick={() => {
                      void compose.saveDraftCopy();
                    }}
                    size="sm"
                    variant="outline"
                  >
                    Save a copy and close
                  </Button>
                ) : null}
              </span>
            </Text>
          ) : null}
        </ComposerFrame>
      </form>
      {snippetDraft !== null && mailboxId ? (
        <SaveSnippetDialog
          initialHtml={snippetDraft.bodyHtml ?? undefined}
          initialText={snippetDraft.bodyText}
          key={mailboxId}
          mailboxId={mailboxId}
          onClose={() => {
            setSnippetDraft(null);
          }}
        />
      ) : null}
    </>
  );
};

export const ComposeSurface = (props: ComposeSurfaceProps) => {
  const session = authClient.useSession().data;
  const userId = session?.user.id;
  const sessionId = session?.session.id;
  const recovery = draftRecoveryJournal.session(userId ?? "", sessionId);
  const { initialDraft, mailboxId, demoMode, managedDemoMode } = props;
  const needsRemoteLoading =
    !!mailboxId &&
    !!initialDraft &&
    ((demoMode !== true &&
      managedDemoMode !== true &&
      !!initialDraft.draftId) ||
      initialDraft.inlineImages.some((asset) => !!asset.gmailAttachmentId) ||
      (initialDraft.recoveryEditorId !== undefined &&
        initialDraft.inlineImages.length > 0));
  const needsRecoveryLoading =
    !!mailboxId &&
    !!userId &&
    !!sessionId &&
    props.persistDrafts !== false &&
    demoMode !== true &&
    managedDemoMode !== true &&
    (!!initialDraft?.draftId ||
      !!initialDraft?.draftAnchor ||
      !!initialDraft?.replyContext) &&
    initialDraft?.recoveryEditorId === undefined;
  const needsLoading = needsRemoteLoading || needsRecoveryLoading;
  const seedRef = useRef(initialDraft ?? createEmptyComposeDraft());
  const [recoverableSeed, setRecoverableSeed] =
    useState<ComposeDraftState | null>(null);
  const [recoveredCopy, setRecoveredCopy] = useState<ComposeDraftState | null>(
    null
  );
  const loadedRuntimeRef = useRef<ComposeDraftState | null>(null);
  useEffect(
    () => () => {
      if (loadedRuntimeRef.current) {
        clearComposeDraftRuntimeFiles(loadedRuntimeRef.current);
      }
    },
    []
  );
  const {
    data: loadedDraft,
    error,
    isError,
    refetch,
  } = useQuery({
    enabled: needsLoading && recoveredCopy === null,
    gcTime: 0,
    networkMode: "always",
    queryFn: async ({ client, signal }) => {
      const seed = seedRef.current;
      if (!mailboxId) {
        throw new Error("Select a draft to open.");
      }
      let recoveryFailed = false;
      const findRecovery = async (candidate: ComposeDraftState) => {
        if (!userId || !sessionId || recoveryFailed) {
          return null;
        }
        try {
          if (!(await recovery.ready())) {
            return null;
          }
          return await findRecoverableComposeDraft(
            { mailboxId, userId },
            candidate,
            recovery
          );
        } catch (recoveryError) {
          recoveryFailed = true;
          toastError(recoveryError, {
            boundary: "compose-recovery",
            fallback:
              "This browser could not keep a recovery copy. Keep this draft open until it is saved.",
          });
          return null;
        }
      };
      const recovered = await findRecovery(seed);
      setRecoverableSeed(recovered);
      let draft = recovered ?? seed;
      if (!needsRemoteLoading) {
        return draft;
      }
      if (draft.sendUncertain === true) {
        return draft;
      }
      if (
        seed.draftId &&
        demoMode !== true &&
        managedDemoMode !== true &&
        !(recovered && !navigator.onLine) &&
        draft.assistantUnsaved !== true &&
        props.initialDraftNeedsSave !== true
      ) {
        const saved = await rpc.mail.getDraft(
          { draftId: seed.draftId, mailboxId },
          { signal }
        );
        draft = {
          ...seed,
          ...saved,
          draftAnchor: saved.draftAnchor ?? null,
          errorMessage:
            "recipientsUnavailable" in saved && saved.recipientsUnavailable
              ? "The addresses could not be restored. Re-enter them before sending."
              : null,
          lastSavedAt: saved.lastSavedAt,
          messageId: saved.messageId ?? undefined,
          saveStatus: "saved",
        };
      }
      draft = (await findRecovery(draft)) ?? draft;
      if (draft.sendUncertain === true) {
        return draft;
      }
      try {
        const prepared = await prepareLoadedComposeDraft(
          mailboxId,
          draft,
          signal,
          false,
          client
        );
        loadedRuntimeRef.current = prepared;
        return prepared;
      } catch (loadError) {
        clearComposeDraftRuntimeFiles(draft);
        throw loadError;
      }
    },
    queryKey: ["compose-draft", userId, mailboxId, initialDraft?.localId],
    retry: false,
    staleTime: Infinity,
  });
  const reportLoadError = useEffectEvent(() => {
    toastError(error, {
      boundary: "compose-load",
      fallback: "Could not load your draft. Please try again.",
    });
  });
  useEffect(() => {
    if (isError) {
      reportLoadError();
    }
  }, [isError]);
  if (recoveredCopy) {
    return (
      <ReadyComposeSurface
        {...props}
        initialDraft={recoveredCopy}
        key={recoveredCopy.localId}
      />
    );
  }
  if (needsLoading && !loadedDraft) {
    const canRecoverCopy =
      recoverableSeed !== null &&
      error !== null &&
      typeof error === "object" &&
      (Reflect.get(error, "code") === "NOT_FOUND" ||
        Reflect.get(error, "status") === 404);
    return (
      <>
        {props.variant === "inline" ? null : (
          <ComposeWorkspaceHeader
            closeAction={{ label: "Close composer", onClick: props.onClose }}
            onOpenSidebar={props.onOpenSidebar}
          />
        )}
        <output
          className={cn("flex flex-col items-center justify-center gap-3 p-6", {
            "min-h-42": props.variant === "inline",
          })}
        >
          {isError ? (
            <>
              <Text>Could not load your draft.</Text>
              {canRecoverCopy ? (
                <>
                  <Text>
                    Your saved draft is no longer available. Recover your text
                    as a new draft.
                  </Text>
                  <Button
                    onClick={() => {
                      setRecoveredCopy(
                        createRecoveredComposeCopy(recoverableSeed)
                      );
                    }}
                  >
                    Recover as copy
                  </Button>
                </>
              ) : null}
              <Button
                onClick={() => {
                  void refetch();
                }}
                variant="outline"
              >
                Try again
              </Button>
              {props.variant === "inline" ? (
                <Button onClick={props.onClose} variant="ghost">
                  Close
                </Button>
              ) : null}
            </>
          ) : (
            // Most drafts are ready within a few frames, so wait before saying so.
            <span className="flex flex-col items-center gap-3 transition-opacity delay-300 starting:opacity-0">
              <Icon aria-hidden animation="spin" icon={Loading03Icon} />
              <Text>Loading draft…</Text>
            </span>
          )}
        </output>
      </>
    );
  }
  return (
    <ReadyComposeSurface
      {...props}
      initialDraft={needsLoading ? loadedDraft : initialDraft}
    />
  );
};

export const ComposeWorkspace = ({
  demoMode,
  initialDraft,
  initialDraftNeedsSave = false,
  mailboxId,
  managedDemoMode,
  onClose,
  onManageSnippets,
  onOpenSidebar,
  onRestoreUndoneSend,
  onSwitchSenderMailbox,
  persistDrafts,
  senderEmail,
  senderMailbox,
  senderMailboxes,
}: ComposeWorkspaceProps) => {
  const queryClient = useQueryClient();
  const [senderSession, setSenderSession] = useState(() => ({
    draft: initialDraft ?? null,
    mailboxId,
    needsSave: initialDraftNeedsSave,
    senderEmail:
      senderMailboxes?.find((sender) => sender.id === mailboxId)
        ?.emailAddress ??
      senderEmail ??
      null,
  }));
  const savedSenderDrafts = useRef(new Map<string, ComposeDraftState>());
  const cleanupPromiseRef = useRef<Promise<void> | null>(null);
  const finishPromiseRef = useRef<Promise<void> | null>(null);
  const selectedSender =
    senderMailboxes?.find((sender) => sender.id === senderSession.mailboxId) ??
    (senderMailbox?.id === senderSession.mailboxId ? senderMailbox : undefined);
  const senderBoundToInitialDraft =
    !!initialDraft &&
    ((initialDraft.draftId?.trim() ?? "") !== "" ||
      (initialDraft.messageId?.trim() ?? "") !== "" ||
      !!initialDraft.replyContext ||
      !!initialDraft.draftAnchor ||
      initialDraft.recoveryEditorId !== undefined);
  const cleanupInactiveDrafts = async (): Promise<void> => {
    if (cleanupPromiseRef.current !== null) {
      await cleanupPromiseRef.current;
      return;
    }
    const inactiveDrafts = [...savedSenderDrafts.current].filter(
      ([sourceMailboxId, draft]) =>
        sourceMailboxId !== senderSession.mailboxId &&
        sourceMailboxId !== "" &&
        draft.assistantUnsaved !== true &&
        (draft.draftId?.trim() ?? "") !== ""
    );
    cleanupPromiseRef.current = (async () => {
      for (const [sourceMailboxId, draft] of inactiveDrafts) {
        try {
          if (demoMode === true) {
            await deleteDemoDraft(draft);
          } else if (managedDemoMode === true) {
            await deleteManagedDemoDraft(draft);
          } else {
            await deleteComposeDraft(sourceMailboxId, draft);
          }
        } catch (error) {
          toastError(error, {
            boundary: "compose-inactive-draft-cleanup",
            fallback:
              "An older draft could not be removed. You can delete it from Drafts.",
          });
          continue;
        }
        try {
          await refreshCachedMailboxQueries(
            queryClient,
            sourceMailboxId,
            "drafts"
          );
        } catch (error) {
          toastError(error, {
            boundary: "compose-inactive-draft-refresh",
            fallback:
              "An older draft was removed. Refresh Drafts to update the list.",
          });
        }
      }
    })();
    await cleanupPromiseRef.current;
  };
  const finishCompose = (afterClose: () => void) => {
    if (finishPromiseRef.current !== null) {
      return;
    }
    finishPromiseRef.current = (async () => {
      await cleanupInactiveDrafts();
      afterClose();
    })();
  };

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col",
        entranceMotionVariants({ effect: "slide" })
      )}
      data-compose-workspace
    >
      <ComposeSurface
        allowSenderSwitch={!senderBoundToInitialDraft}
        beforeNavigate={cleanupInactiveDrafts}
        className="flex-1"
        demoMode={demoMode}
        initialDraft={senderSession.draft}
        initialDraftNeedsSave={senderSession.needsSave}
        key={senderSession.mailboxId ?? "none"}
        mailboxId={senderSession.mailboxId}
        managedDemoMode={managedDemoMode}
        onClose={() => {
          finishCompose(onClose);
        }}
        onOpenSidebar={onOpenSidebar}
        onManageSnippets={
          onManageSnippets
            ? () => {
                finishCompose(onManageSnippets);
              }
            : undefined
        }
        onRestoreUndoneSend={onRestoreUndoneSend}
        onSenderSwitch={async (
          nextMailboxId,
          currentDraft,
          transferDraft,
          hasAuthoredContent,
          handoff
        ) => {
          await onSwitchSenderMailbox?.(nextMailboxId);
          if (!handoff.isCurrent()) {
            return false;
          }
          return await handoff.completeSenderSwitch(() => {
            if (senderSession.mailboxId && selectedSender !== undefined) {
              savedSenderDrafts.current.set(
                senderSession.mailboxId,
                currentDraft
              );
            }
            const savedDraft = savedSenderDrafts.current.get(nextMailboxId);
            setSenderSession({
              draft: savedDraft
                ? {
                    ...savedDraft,
                    assistantUnsaved: transferDraft.assistantUnsaved,
                    attachments: transferDraft.attachments,
                    bodyHtml: transferDraft.bodyHtml,
                    bodyText: transferDraft.bodyText,
                    errorMessage: null,
                    followUpReminder: transferDraft.followUpReminder,
                    inlineImages: transferDraft.inlineImages,
                    recipients: transferDraft.recipients,
                    saveStatus: "idle",
                    subject: transferDraft.subject,
                    updatedAt: Date.now(),
                  }
                : transferDraft,
              mailboxId: nextMailboxId,
              needsSave:
                (savedDraft?.draftId?.trim() ?? "") !== "" ||
                hasAuthoredContent,
              senderEmail:
                senderMailboxes?.find((sender) => sender.id === nextMailboxId)
                  ?.emailAddress ?? null,
            });
          });
        }}
        persistDrafts={persistDrafts}
        senderEmail={selectedSender?.emailAddress ?? senderSession.senderEmail}
        senderMailbox={selectedSender}
        senderMailboxes={senderMailboxes}
        senderUnavailable={
          senderMailboxes !== undefined && selectedSender === undefined
        }
      />
    </div>
  );
};
