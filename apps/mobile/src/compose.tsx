import {
  composeMessageInputSchema,
  composeSendFormValuesSchema,
  getSnippetFieldLabel,
  getSnippetMarkers,
  resolveSnippetVariables,
} from "@quieter/mail/compose/schema";
import { composeSenderAddressSchema } from "@quieter/mail/compose/sender";
import type { ScheduledSendTime } from "@quieter/mail/scheduled-send";
import type { RouterOutputs } from "@quieter/orpc-client";
import {
  Text,
  TextInput,
  Action,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import { onlineManager, useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { getDocumentAsync } from "expo-document-picker";
import { File as CacheFile, Paths } from "expo-file-system";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  SlideInDown,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import {
  checkAttachmentSize,
  ComposeAssetError,
  createComposeFile,
  loadComposeAssets,
  mergeSavedAssets,
} from "./compose-assets";
import type {
  ComposeDraft,
  ComposeDelivery,
  ComposeTarget,
} from "./compose-model";
import {
  copyComposeDraft,
  createComposeModel,
  getSnippetContext,
  restoreComposeModel,
  composePayload,
} from "./compose-model";
import { ComposeOptions } from "./compose-options";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { openWeb } from "./settings-links";
import type { Mailbox } from "./sidebar";

type Props = {
  client: MobileClient;
  mailbox: Mailbox;
  target: ComposeTarget;
  onClose: () => void;
  onSent: (delivery: ComposeDelivery) => void;
};

const titles = {
  draft: "Draft",
  forward: "Forward",
  new: "New message",
  reply: "Reply",
  "reply-all": "Reply all",
};

export const Composer = (props: Props) => {
  const { client, mailbox, target, onClose } = props;
  const mailboxId = mailbox.id;
  const colors = useColors();
  const close = useRef(onClose);
  const draftId = target.kind === "draft" ? target.draftId : null;
  const saved = useQuery({
    ...client.orpc.mail.getDraft.queryOptions({
      input: { draftId: draftId ?? "", mailboxId },
    }),
    enabled: draftId !== null,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const content = (
    <GestureHandlerRootView style={styles.overlay}>
      {target.kind === "draft" && !saved.data ? (
        <View style={[styles.loading, { backgroundColor: colors.background }]}>
          {saved.isError ? (
            <>
              <Text style={{ color: colors.text }}>
                {mailErrorMessage(saved.error, "Could not open this draft.")}
              </Text>
              <Action label="Try again" onPress={() => void saved.refetch()} />
            </>
          ) : (
            <ActivityIndicator color={colors.primary} />
          )}
          <Action label="Close" secondary onPress={onClose} />
        </View>
      ) : (
        <Editor
          {...props}
          initial={target.kind === "draft" ? saved.data : undefined}
          close={close}
        />
      )}
    </GestureHandlerRootView>
  );
  // Leave UIKit's presentation slot free for the native menu and option sheets.
  if (Platform.OS === "ios") {
    return (
      <Animated.View
        accessibilityViewIsModal
        entering={SlideInDown.duration(250).reduceMotion(ReduceMotion.System)}
        style={StyleSheet.absoluteFill}
      >
        {content}
      </Animated.View>
    );
  }
  return (
    <Modal
      animationType="slide"
      transparent
      visible
      navigationBarTranslucent
      statusBarTranslucent
      onRequestClose={() => {
        close.current();
      }}
    >
      {content}
    </Modal>
  );
};

const Editor = ({
  client,
  mailbox,
  target,
  onClose,
  onSent,
  close,
  initial,
}: Props & {
  close: { current: () => void };
  initial?: Parameters<typeof restoreComposeModel>[0];
}) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { id: mailboxId, emailAddress: mailboxAddress } = mailbox;
  const senderDomain = mailbox.capabilities.canSetSenderName
    ? mailbox.senderDomain
    : null;
  const [original, setOriginal] = useState(() => {
    if (initial) {
      return restoreComposeModel(initial);
    }
    if (target.kind === "draft") {
      throw new Error("Missing draft.");
    }
    return createComposeModel(target, mailboxAddress, senderDomain);
  });
  const [draft, setDraft] = useState(original.draft);
  const [copy, setCopy] = useState(
    Boolean(draft.recipients.cc || draft.recipients.bcc)
  );
  const [quoted, setQuoted] = useState(false);
  const [expanded, setExpanded] = useState(target.kind === "new");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState<"send" | "schedule">();
  const selection = useRef<{ start: number; end: number } | null>(null);
  const messageInput = useRef<ComponentRef<typeof TextInput>>(null);
  const reconnect = mailbox.connectionStatus === "needs_reconnect";
  const canSend = !reconnect && mailbox.capabilities.canSend;
  const [plainText, setPlainText] = useState(false);
  const protectFormatting = original.richText === true && !plainText;
  const [picking, setPicking] = useState(false);
  const locked = useRef(false);
  const dirty = draft.saveStatus === "dirty";
  const sender = draft.senderAddress?.trim().toLowerCase();
  const invalidSender = Boolean(
    senderDomain &&
    sender &&
    (!sender.endsWith(`@${senderDomain}`) ||
      !composeSenderAddressSchema.safeParse(sender).success)
  );
  const refresh = async () => {
    await client.queryClient.invalidateQueries({
      queryKey: ["mail", mailboxId],
    });
  };
  const save = useMutation({
    mutationFn: async ({
      snapshot,
    }: {
      snapshot: ComposeDraft;
      leave: boolean;
    }) => {
      const uploaded = await loadComposeAssets(
        client,
        mailboxId,
        composePayload(snapshot, original, mailbox, "draft")
      );
      const result = await client.rpc.mail.saveDraft({
        draft: uploaded,
        mailboxId,
      });
      return { result, uploaded };
    },
    networkMode: "always",
    onError: (cause) => {
      if (
        "data" in cause &&
        typeof cause.data === "object" &&
        cause.data !== null &&
        "draftConflict" in cause.data &&
        cause.data.draftConflict === true
      ) {
        setConflict(true);
        return;
      }
      setError(
        cause instanceof ComposeAssetError
          ? cause.message
          : mailErrorMessage(
              cause,
              "Could not save your draft. Please try again."
            )
      );
    },
    onSettled: () => {
      locked.current = false;
    },
    onSuccess: ({ result, uploaded }, { snapshot, leave }) => {
      setDraft((current) => ({
        ...current,
        attachments: mergeSavedAssets(
          current.attachments,
          uploaded.attachments,
          result.attachments
        ),
        baseRevision: result.baseRevision,
        draftId: result.draftId,
        inlineImages: mergeSavedAssets(
          current.inlineImages,
          uploaded.inlineImages,
          result.inlineImages
        ),
        messageId: result.messageId,
        saveStatus: current === snapshot ? "saved" : "dirty",
      }));
      void refresh();
      if (leave) {
        onClose();
      }
    },
  });
  const attempt = {
    mailboxId,
    sendOperationId: draft.sendOperationId ?? draft.localId,
  };
  const resumeEditing = (message: string, restored?: typeof original) => {
    if (restored) {
      setOriginal(restored);
      setPlainText(false);
      setCopy(
        Boolean(restored.draft.recipients.cc || restored.draft.recipients.bcc)
      );
      selection.current = null;
      setQuoted(false);
      void refresh();
    }
    const sendOperationId = randomUUID();
    setDraft((current) => ({
      ...(restored?.draft ?? current),
      sendOperationId,
      sendUncertain: false,
    }));
    setUncertain(undefined);
    setError(message);
  };
  const recover = useMutation({
    mutationFn: async (recovery: {
      draftId?: string | null;
      message: string;
    }) => {
      let { draftId } = recovery;
      const options = { signal: AbortSignal.timeout(30_000) };
      if (!draftId) {
        // Even a failed hold reserves its source draft until Undo releases it.
        const result = await client.rpc.mail.undoSend(attempt, options);
        if (result.status === "abandoned") {
          return null;
        }
        ({ draftId } = result);
      }
      if (!draftId) {
        throw new Error("Draft restoration pending.");
      }
      return restoreComposeModel(
        await client.rpc.mail.getDraft({ draftId, mailboxId }, options)
      );
    },
    networkMode: "always",
    onError: (cause) => {
      setError(
        mailErrorMessage(
          cause,
          "Couldn’t recover the draft. Check delivery again before retrying."
        )
      );
    },
    onSuccess: (restored, { message }) => {
      resumeEditing(message, restored ?? undefined);
    },
  });
  const receiveDelivery = (result: ComposeDelivery) => {
    if (result.status === "preparing" || result.status === "uncertain") {
      setUncertain("send");
      setError(
        result.errorMessage ||
          "Delivery is still unconfirmed. Tap Check to get the latest status."
      );
      return;
    }
    if (result.status === "failed" || result.status === "canceled") {
      setUncertain("send");
      recover.mutate({
        draftId: result.draftId,
        message:
          result.errorMessage ||
          (result.status === "failed"
            ? "Message wasn’t sent. You can edit it and try again."
            : "Send canceled. You can edit your draft."),
      });
      return;
    }
    void refresh();
    onSent(result);
    onClose();
  };
  const receiveSchedule = (
    result: RouterOutputs["scheduledSends"]["create"]
  ) => {
    void refresh();
    void client.queryClient.invalidateQueries({
      queryKey: client.orpc.scheduledSends.list.queryOptions({
        input: { mailboxId },
      }).queryKey,
    });
    const time = new Date(result.sendAt).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: result.timeZone,
    });
    const notices = {
      cancelled: "Schedule canceled. Check Drafts for your message.",
      failed: "Couldn’t schedule this message. Review it in Scheduled.",
      preparing: "Scheduling is being confirmed. Check Scheduled for updates.",
      scheduled: `Scheduled for ${time}. You can change or cancel it in Scheduled.`,
      sending: "Your message is sending.",
      sent: "Message sent.",
      uncertain:
        "Delivery hasn’t been confirmed. Check Scheduled before sending another copy.",
    };
    onClose();
    Alert.alert(notices[result.status], result.errorMessage ?? undefined);
  };
  const recoverSchedule = useMutation({
    mutationFn: async () =>
      await client.rpc.scheduledSends.recoverAttempt(attempt, {
        signal: AbortSignal.timeout(30_000),
      }),
    networkMode: "always",
    onError: (cause) => {
      setError(
        mailErrorMessage(
          cause,
          "Couldn’t check the schedule. Reconnect and try again."
        )
      );
    },
    onSettled: () => {
      locked.current = false;
    },
    onSuccess: (result) => {
      if (result.status === "scheduled") {
        receiveSchedule(result.scheduled);
      } else {
        resumeEditing(
          "Message wasn’t scheduled. Choose a new time or send it now."
        );
      }
    },
  });
  const send = useMutation({
    mutationFn: async ({
      snapshot,
      schedule,
    }: {
      snapshot: ComposeDraft;
      schedule?: ScheduledSendTime;
    }) => {
      const message = await loadComposeAssets(client, mailboxId, snapshot);
      if (schedule) {
        return {
          scheduled: await client.rpc.scheduledSends.create({
            mailboxId,
            message,
            ...schedule,
          }),
        };
      }
      return {
        delivery: await client.rpc.mail.sendMessage({ mailboxId, message }),
      };
    },
    networkMode: "always",
    onError: (cause, { schedule }) => {
      if (cause instanceof ComposeAssetError) {
        setError(cause.message);
        return;
      }
      const data =
        "data" in cause && typeof cause.data === "object" && cause.data !== null
          ? cause.data
          : undefined;
      const rejected =
        (data !== undefined &&
          (("sendNotStarted" in data && data.sendNotStarted === true) ||
            ("sendRejected" in data && data.sendRejected === true))) ||
        ("status" in cause &&
          typeof cause.status === "number" &&
          cause.status >= 400 &&
          cause.status < 500 &&
          cause.status !== 408 &&
          !(
            data &&
            "deliveryUncertain" in data &&
            data.deliveryUncertain === true
          ));
      if (rejected) {
        if (data && "draftConflict" in data && data.draftConflict === true) {
          setConflict(true);
          return;
        }
        setError(
          mailErrorMessage(
            cause,
            "Couldn’t submit this message. Please try again."
          )
        );
        return;
      }
      setUncertain(schedule ? "schedule" : "send");
      setError(
        schedule
          ? "Couldn’t confirm the schedule. Tap Check before sending another copy."
          : "Couldn’t confirm delivery. Tap Check to get the latest status."
      );
    },
    onSettled: () => {
      locked.current = false;
    },
    onSuccess: (result) => {
      if (result.scheduled) {
        receiveSchedule(result.scheduled);
      } else {
        receiveDelivery(result.delivery);
      }
    },
  });
  const delivery = useQuery(
    client.orpc.mail.getComposeDelivery.queryOptions({
      enabled: false,
      input: attempt,
      networkMode: "always",
      retry: false,
    })
  );
  const checkDelivery = async () => {
    if (locked.current) {
      return;
    }
    locked.current = true;
    if (uncertain === "schedule") {
      recoverSchedule.mutate();
      return;
    }
    const result = await delivery.refetch();
    locked.current = false;
    if (!result.isSuccess) {
      setError(
        mailErrorMessage(
          result.error,
          "Couldn’t check delivery. Try again when you’re connected."
        )
      );
      return;
    }
    const { data } = result;
    if (data.status === "held") {
      receiveDelivery(data.held);
    } else if (data.status === "sent") {
      void refresh();
      onClose();
      Alert.alert("Message sent");
    } else if (data.status === "rejected") {
      resumeEditing(
        "Your message wasn’t sent. You can edit it or try sending again."
      );
    } else {
      setError(
        "Delivery is still unconfirmed. Check again before sending another copy."
      );
    }
  };
  const discard = useMutation({
    mutationFn: async () => {
      if (draft.draftId) {
        await client.rpc.mail.deleteDraft({
          baseRevision: draft.baseRevision,
          draftId: draft.draftId,
          mailboxId,
        });
      }
    },
    networkMode: "always",
    onError: (cause) => {
      setError(
        mailErrorMessage(
          cause,
          "Could not discard this draft. Please try again."
        )
      );
    },
    onSettled: () => {
      locked.current = false;
    },
    onSuccess: () => {
      void refresh();
      onClose();
    },
  });
  const busy =
    save.isPending ||
    send.isPending ||
    picking ||
    discard.isPending ||
    recover.isPending ||
    recoverSchedule.isPending ||
    delivery.isFetching;
  const editable =
    canSend &&
    !send.isPending &&
    !discard.isPending &&
    !uncertain &&
    !(save.isPending && save.variables.leave);
  const edit = (change: Partial<ComposeDraft>) => {
    setError("");
    setDraft((current) => ({
      ...current,
      ...change,
      saveStatus: "dirty",
      updatedAt: Date.now(),
    }));
  };
  const submit = (schedule?: ScheduledSendTime) => {
    if (locked.current || busy || conflict || uncertain || !canSend) {
      return;
    }
    if (!onlineManager.isOnline()) {
      setError("You’re offline. Reconnect and try again.");
      return;
    }
    if (invalidSender || (!sender && mailboxAddress.startsWith("*@"))) {
      setError("Choose a valid From address before sending.");
      return;
    }
    if (
      draft.followUpReminder &&
      Date.parse(draft.followUpReminder.dueAt) <= Date.now()
    ) {
      setError("Choose a future follow-up time or remove the reminder.");
      return;
    }
    const form = composeSendFormValuesSchema.safeParse({
      ...draft.recipients,
      bodyHtml: draft.bodyHtml,
      bodyText: draft.bodyText,
      senderAddress: draft.senderAddress ?? "",
      senderName: draft.senderName ?? "",
      subject: draft.subject,
    });
    if (!form.success) {
      const [issue] = form.error.issues;
      if (issue?.path[0] === "cc" || issue?.path[0] === "bcc") {
        setCopy(true);
      }
      setError(issue?.message ?? "Check your recipients and try again.");
      return;
    }
    if (
      (!draft.draftAnchor || original.quote) &&
      draft.bodyText.includes("{{")
    ) {
      const context = getSnippetContext(mailbox, draft);
      const { fields } = resolveSnippetVariables(draft.bodyText, context);
      if (fields.length) {
        const first = getSnippetMarkers(draft.bodyText).find(
          ({ start, end }) =>
            resolveSnippetVariables(draft.bodyText.slice(start, end), context)
              .fields.length > 0
        );
        if (first) {
          messageInput.current?.focus();
          messageInput.current?.setSelection(first.start, first.end);
        }
        setError(
          `Fill in ${fields.map(getSnippetFieldLabel).join(", ")} before sending.`
        );
        return;
      }
    }
    const message = composePayload(draft, original, mailbox, "send");
    const parsed = composeMessageInputSchema.safeParse(message);
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ??
          "Check your recipients and try again."
      );
      return;
    }
    locked.current = true;
    setError("");
    send.mutate({ schedule, snapshot: parsed.data });
  };
  const persist = save.mutate;
  const failedSave = save.isError && save.variables.snapshot === draft;
  useEffect((): (() => void) | undefined => {
    if (
      !canSend ||
      !dirty ||
      busy ||
      conflict ||
      failedSave ||
      invalidSender ||
      uncertain
    ) {
      return undefined;
    }
    const saveDraft = () => {
      if (locked.current) {
        return;
      }
      locked.current = true;
      persist({ leave: false, snapshot: draft });
    };
    const timeout = setTimeout(saveDraft, 1800);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        saveDraft();
      }
    });
    return () => {
      subscription.remove();
      clearTimeout(timeout);
    };
  }, [
    busy,
    canSend,
    conflict,
    dirty,
    draft,
    failedSave,
    invalidSender,
    persist,
    uncertain,
  ]);
  const saveCopy = () => {
    if (busy || locked.current || !canSend || !conflict || invalidSender) {
      return;
    }
    locked.current = true;
    const snapshot = copyComposeDraft(draft);
    setConflict(false);
    setError("");
    setDraft(snapshot);
    persist({ leave: false, snapshot });
  };
  const dismiss = () => {
    if (locked.current || busy) {
      return;
    }
    if (uncertain) {
      Alert.alert(
        "Close before confirming delivery?",
        dirty
          ? "Your message may still send. Closing loses unsaved changes and stops delivery checks."
          : "Your message may still send. Closing stops delivery checks.",
        [
          { style: "cancel", text: "Keep open" },
          {
            onPress: onClose,
            style: "destructive",
            text: dirty ? "Close without saving" : "Close",
          },
        ]
      );
      return;
    }
    if (!dirty) {
      onClose();
      return;
    }
    if (canSend && invalidSender) {
      setError("Correct or clear the From address to save your draft.");
      return;
    }
    const saveAndClose = () => {
      locked.current = true;
      setError("");
      persist({ leave: true, snapshot: draft });
    };
    if (save.isError || conflict || !canSend || !onlineManager.isOnline()) {
      locked.current = true;
      Alert.alert(
        "Close without saving?",
        draft.draftId
          ? "Only the last saved version will remain in Drafts."
          : "Your unsaved message will be lost.",
        [
          {
            onPress: () => {
              locked.current = false;
            },
            style: "cancel",
            text: "Keep open",
          },
          {
            onPress: onClose,
            style: "destructive",
            text: "Close without saving",
          },
          ...(onlineManager.isOnline() && canSend && !conflict
            ? [{ onPress: saveAndClose, text: "Retry save" }]
            : []),
        ]
      );
      return;
    }
    saveAndClose();
  };
  useImperativeHandle(close, () => dismiss);
  const remove = () => {
    if (locked.current || busy) {
      return;
    }
    locked.current = true;
    Alert.alert("Discard draft?", "Your draft will be removed.", [
      {
        onPress: () => {
          locked.current = false;
        },
        style: "cancel",
        text: "Cancel",
      },
      {
        onPress: () => {
          discard.mutate();
        },
        style: "destructive",
        text: "Discard",
      },
    ]);
  };
  const attach = async () => {
    if (locked.current || busy) {
      return;
    }
    locked.current = true;
    setPicking(true);
    try {
      const picked = await getDocumentAsync({ copyToCacheDirectory: true });
      if (picked.canceled) {
        return;
      }
      const [asset] = picked.assets;
      if (!asset?.uri.startsWith(Paths.cache.uri)) {
        throw new Error("Missing cached file.");
      }
      const cache = new CacheFile(asset.uri);
      try {
        const size = asset.size ?? cache.size;
        checkAttachmentSize(draft, size);
        // Expo File implements Blob but oRPC checks instanceof Blob. XHR reads the
        // picker copy into the native blob store without a base64 conversion.
        // oxlint-disable-next-line promise/avoid-new -- Native XHR exposes callbacks only.
        const blob = await new Promise<Blob>((resolve, reject) => {
          const request = new XMLHttpRequest();
          request.open("GET", asset.uri);
          request.responseType = "blob";
          request.addEventListener("loadend", () => {
            if (request.response instanceof Blob) {
              resolve(request.response);
            } else {
              reject(new Error("Could not read the file."));
            }
          });
          request.send();
        });
        const mimeType = asset.mimeType || "application/octet-stream";
        const file = createComposeFile(blob, asset.name, mimeType);
        edit({
          attachments: [
            ...draft.attachments,
            {
              file,
              id: randomUUID(),
              isInline: false,
              mimeType,
              name: asset.name,
              size,
            },
          ],
        });
      } finally {
        if (cache.exists) {
          cache.delete();
        }
      }
    } catch (error_) {
      setError(
        error_ instanceof ComposeAssetError
          ? error_.message
          : "Could not attach the file. Please try again."
      );
    } finally {
      locked.current = false;
      setPicking(false);
    }
  };
  const top = insets.top + 6;
  const travel = Math.min(164, (height - top) * 0.21);
  const offset = useSharedValue(expanded ? 0 : 1);
  const start = useSharedValue(expanded ? 0 : 1);
  const expand = (value: boolean) => {
    setExpanded(value);
    offset.value = withSpring(value ? 0 : 1, { damping: 24, stiffness: 260 });
  };
  const gesture = usePanGesture({
    onActivate: () => {
      "worklet";
      start.value = offset.value;
    },
    onDeactivate: (event) => {
      "worklet";
      const full = event.canceled
        ? start.value === 0
        : offset.value + event.velocityY / 1800 < 0.5;
      scheduleOnRN(expand, full);
    },
    onUpdate: (event) => {
      "worklet";
      offset.value = Math.max(
        0,
        Math.min(1.35, start.value + event.translationY / Math.max(1, travel))
      );
    },
  });
  const sheetStyle = useAnimatedStyle(() => ({
    marginTop: top + offset.value * travel,
  }));
  let status = "";
  if (draft.saveStatus === "saved") {
    status = "Draft saved";
  }
  if (save.isPending) {
    status = "Saving…";
  }
  if (send.isPending) {
    status = send.variables.schedule ? "Scheduling…" : "Sending…";
  }
  const recipientFields = copy
    ? (["to", "cc", "bcc"] as const)
    : (["to"] as const);
  return (
    <KeyboardAvoidingView style={styles.fill} behavior="padding">
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel={
          uncertain ? "Close message" : "Save and close draft"
        }
        onPress={dismiss}
      />
      <Animated.View
        style={[
          styles.sheet,
          { backgroundColor: expanded ? colors.background : colors.section },
          sheetStyle,
        ]}
      >
        <GestureDetector gesture={gesture}>
          <View style={styles.gripArea}>
            <View style={[styles.grip, { backgroundColor: colors.muted }]} />
          </View>
        </GestureDetector>
        <View style={styles.header}>
          <IconButton
            name="ChevronDown"
            label={uncertain ? "Close message" : "Save and close draft"}
            disabled={busy}
            onPress={dismiss}
          />
          <Text
            accessibilityRole="header"
            style={[styles.title, styles.fill, { color: colors.text }]}
            numberOfLines={1}
          >
            {titles[target.kind]}
          </Text>
          {status ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.status, { color: colors.muted }]}
              numberOfLines={1}
            >
              {status}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uncertain ? "Check delivery" : "Send"}
            disabled={busy || conflict || (!canSend && !uncertain)}
            style={styles.sendTarget}
            onPress={
              uncertain
                ? () => void checkDelivery()
                : () => {
                    submit();
                  }
            }
          >
            <View
              style={[
                styles.send,
                { backgroundColor: colors.primary },
                (busy || conflict || (!canSend && !uncertain)) && styles.dim,
              ]}
            >
              <Icon
                name={uncertain ? "Search" : "ArrowUp"}
                size={15}
                color={colors.onPrimary}
              />
              <Text style={[styles.sendText, { color: colors.onPrimary }]}>
                {uncertain ? "Check" : "Send"}
              </Text>
            </View>
          </Pressable>
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={styles.content}
          style={styles.fill}
          automaticallyAdjustKeyboardInsets={false}
        >
          <View style={[styles.row, styles.from]}>
            <Text style={[styles.recipient, { color: colors.muted }]}>
              From
            </Text>
            {senderDomain ? (
              <View style={styles.fill}>
                {draft.senderName ? (
                  <Text style={{ color: colors.text }}>{draft.senderName}</Text>
                ) : null}
                <TextInput
                  accessibilityLabel="From address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={editable}
                  keyboardType="email-address"
                  placeholder={
                    mailboxAddress.startsWith("*@")
                      ? `Address at ${senderDomain}`
                      : mailboxAddress
                  }
                  placeholderTextColor={colors.muted}
                  style={[styles.input, { color: colors.text }]}
                  value={draft.senderAddress ?? ""}
                  onFocus={() => {
                    expand(true);
                  }}
                  onChangeText={(senderAddress) => {
                    edit({ senderAddress });
                  }}
                />
              </View>
            ) : (
              <Text
                selectable
                style={[
                  styles.fill,
                  styles.fromAddress,
                  { color: colors.text },
                ]}
              >
                {draft.senderName && mailbox.capabilities.canSetSenderName
                  ? `${draft.senderName} <${draft.senderAddress || mailboxAddress}>`
                  : draft.senderAddress || mailboxAddress}
              </Text>
            )}
          </View>
          {original.recipientsUnavailable === true &&
            !draft.recipients.to.trim() && (
              <Text
                accessibilityRole="alert"
                style={[styles.error, { color: colors.danger }]}
              >
                The addresses could not be restored. Re-enter them before
                sending.
              </Text>
            )}
          {recipientFields.map((field) => (
            <View key={field} style={styles.row}>
              <Text style={[styles.recipient, { color: colors.muted }]}>
                {{ bcc: "Bcc", cc: "Cc", to: "To" }[field]}
              </Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                onFocus={() => {
                  expand(true);
                }}
                accessibilityLabel={field}
                placeholder={field === "to" ? "Recipients" : undefined}
                placeholderTextColor={colors.muted}
                editable={editable}
                style={[styles.input, styles.fill, { color: colors.text }]}
                value={draft.recipients[field]}
                onChangeText={(value) => {
                  edit({ recipients: { ...draft.recipients, [field]: value } });
                }}
              />
              {field === "to" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    copy ? "Hide Cc and Bcc" : "Show Cc and Bcc"
                  }
                  accessibilityState={{ expanded: copy }}
                  style={({ pressed }) => [styles.cc, pressed && styles.dim]}
                  onPress={() => {
                    setCopy(!copy);
                  }}
                >
                  {copy ? (
                    <Icon name="ChevronUp" size={16} color={colors.muted} />
                  ) : (
                    <Text style={{ color: colors.muted, fontSize: 13 }}>
                      Cc Bcc
                    </Text>
                  )}
                </Pressable>
              ) : null}
            </View>
          ))}
          <TextInput
            accessibilityLabel="Subject"
            placeholder="Subject"
            editable={editable}
            placeholderTextColor={colors.muted}
            style={[styles.input, styles.subject, { color: colors.text }]}
            value={draft.subject}
            onChangeText={(subject) => {
              edit({ subject });
            }}
          />
          {protectFormatting && editable && (
            <View>
              <Text style={{ color: colors.muted }}>
                Editing this message will remove formatting, links and inline
                image placement from the saved draft.
              </Text>
              <Action
                secondary
                label="Edit as plain text"
                onPress={() => {
                  setPlainText(true);
                }}
              />
            </View>
          )}
          <TextInput
            accessibilityLabel="Message"
            ref={messageInput}
            multiline
            editable={editable && !protectFormatting}
            placeholder="Write a message"
            placeholderTextColor={colors.muted}
            scrollEnabled={false}
            style={[styles.input, styles.body, { color: colors.text }]}
            value={draft.bodyText}
            onSelectionChange={({ nativeEvent }) => {
              selection.current = nativeEvent.selection;
            }}
            onChangeText={(bodyText) => {
              edit({ bodyText });
            }}
          />
          {original.quote ? (
            <View>
              <Pressable
                style={styles.row}
                onPress={() => {
                  setQuoted(!quoted);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: quoted }}
              >
                <Icon name="Ellipsis" color={colors.muted} size={17} />
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {quoted ? "Hide quoted message" : "Show quoted message"}
                </Text>
              </Pressable>
              {quoted ? (
                <Text selectable style={{ color: colors.muted }}>
                  {original.quote.text}
                </Text>
              ) : null}
            </View>
          ) : null}
          {draft.attachments.map((item) => (
            <View key={item.id} style={styles.row}>
              <Icon name="FileText" color={colors.muted} />
              <Text
                numberOfLines={1}
                style={[styles.fill, { color: colors.text, fontSize: 14 }]}
              >
                {item.name}
              </Text>
              <IconButton
                name="X"
                label={`Remove ${item.name}`}
                disabled={!editable}
                onPress={() => {
                  edit({
                    attachments: draft.attachments.filter(
                      (f) => f.id !== item.id
                    ),
                  });
                }}
              />
            </View>
          ))}
        </ScrollView>
        {reconnect && (
          <View style={styles.content}>
            <Action
              label="Reconnect to keep editing"
              onPress={() => {
                openWeb({
                  mailboxId,
                  organizationId: mailbox.organizationId ?? undefined,
                  tab: "mailboxes",
                });
              }}
            />
          </View>
        )}
        {conflict || error ? (
          <Text
            accessibilityRole="alert"
            style={[styles.error, { color: colors.danger }]}
          >
            {conflict
              ? "This draft changed elsewhere. Save a copy to keep your edits."
              : error}
          </Text>
        ) : null}
        <View style={[styles.bottom, { paddingBottom: insets.bottom }]}>
          {uncertain === "send" && (
            <View style={styles.fill}>
              <Action
                label="Cancel send and edit"
                secondary
                disabled={busy}
                onPress={() => {
                  recover.mutate({
                    message: "Send canceled. You can edit your draft.",
                  });
                }}
              />
            </View>
          )}
          {uncertain === "schedule" && (
            <View style={styles.fill}>
              <Text style={{ color: colors.muted }}>
                Check Scheduled before retrying.
              </Text>
            </View>
          )}
          {conflict && (
            <View style={styles.fill}>
              <Action
                label="Save a copy"
                disabled={busy || !canSend || invalidSender}
                onPress={saveCopy}
              />
            </View>
          )}
          {!uncertain && !conflict && (
            <>
              <IconButton
                label="Attach a file"
                name="Paperclip"
                onPress={() => void attach()}
                disabled={busy || !canSend}
              />
              {canSend && (
                <ComposeOptions
                  client={client}
                  mailbox={mailbox}
                  draft={draft}
                  disabled={busy}
                  edit={edit}
                  schedule={submit}
                  insert={(template) => {
                    if (protectFormatting) {
                      setError(
                        "Choose Edit as plain text before inserting a snippet."
                      );
                      return;
                    }
                    const { bodyText } = draft;
                    // Legacy replies may include the sender's own markers. Resolve only the new text.
                    const legacy = Boolean(
                      draft.draftAnchor && !original.quote
                    );
                    const snippet = legacy
                      ? resolveSnippetVariables(
                          template,
                          getSnippetContext(mailbox, draft)
                        )
                      : undefined;
                    const text = snippet?.text ?? template;
                    const position = legacy ? 0 : bodyText.length;
                    const { start: from, end: to } = selection.current ?? {
                      end: position,
                      start: position,
                    };
                    edit({
                      bodyText:
                        bodyText.slice(0, from) + text + bodyText.slice(to),
                    });
                    selection.current = {
                      end: from + text.length,
                      start: from + text.length,
                    };
                    if (snippet && snippet.fields.length > 0) {
                      setError(
                        `Fill in ${snippet.fields.map(getSnippetFieldLabel).join(", ")} before sending.`
                      );
                    }
                  }}
                />
              )}
              <View style={styles.fill} />
              <IconButton
                label="Discard draft"
                name="Trash2"
                disabled={busy || !canSend}
                color={colors.danger}
                onPress={remove}
              />
            </>
          )}
          <IconButton
            label={expanded ? "Collapse composer" : "Expand composer"}
            name={expanded ? "Minimize2" : "Maximize2"}
            onPress={() => {
              expand(!expanded);
            }}
          />
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  body: {
    fontSize: 16,
    lineHeight: 24,
    minHeight: 140,
    paddingTop: 14,
    textAlignVertical: "top",
  },
  bottom: { alignItems: "center", flexDirection: "row", paddingHorizontal: 6 },
  cc: {
    alignItems: "flex-end",
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
  },
  content: { paddingHorizontal: 20, paddingVertical: 12 },
  dim: { opacity: 0.5 },
  error: {
    fontSize: 14,
    lineHeight: 19,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  fill: { flex: 1 },
  from: { minHeight: 40 },
  fromAddress: { fontSize: 14, lineHeight: 20 },
  grip: { borderRadius: 3, height: 4, width: 36 },
  gripArea: { alignItems: "center", height: 22, justifyContent: "center" },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 52,
    paddingRight: 20,
  },
  input: {
    fontSize: 15,
    minHeight: 48,
    paddingHorizontal: 0,
    paddingVertical: 8,
  },
  loading: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    gap: 12,
    marginTop: "auto",
    padding: 32,
    paddingBottom: 54,
  },
  overlay: { backgroundColor: "rgba(0,0,0,0.29)", flex: 1 },
  recipient: { fontSize: 14, width: 36 },
  row: { alignItems: "center", flexDirection: "row", gap: 12, minHeight: 48 },
  send: {
    alignItems: "center",
    borderRadius: 9,
    flexDirection: "row",
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 12,
  },
  sendTarget: { justifyContent: "center", minHeight: 50, paddingLeft: 12 },
  sendText: { fontSize: 14, fontWeight: "500" },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    flex: 1,
    overflow: "hidden",
  },
  status: { fontSize: 12, maxWidth: "28%" },
  subject: { fontSize: 17, fontWeight: "500", marginTop: 4 },
  title: { fontSize: 17, fontWeight: "500" },
});
