import { composeMessageInputSchema } from "@quieter/mail/compose/schema";
import { onlineManager, useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { getDocumentAsync } from "expo-document-picker";
import { File as CacheFile, Paths } from "expo-file-system";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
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
  createComposeModel,
  restoreComposeModel,
  composePayload,
} from "./compose-model";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { Action, Icon, IconButton, useColors } from "./ui";

type Props = {
  client: MobileClient;
  mailboxId: string;
  mailboxAddress: string;
  senderDomain?: string | null;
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
  const { client, mailboxId, target, onClose } = props;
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
      <GestureHandlerRootView style={styles.overlay}>
        {target.kind === "draft" && !saved.data ? (
          <View
            style={[styles.loading, { backgroundColor: colors.background }]}
          >
            {saved.isError ? (
              <>
                <Text style={{ color: colors.text }}>
                  {mailErrorMessage(saved.error, "Could not open this draft.")}
                </Text>
                <Action
                  label="Try again"
                  onPress={() => void saved.refetch()}
                />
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
    </Modal>
  );
};

const Editor = ({
  client,
  mailboxId,
  mailboxAddress,
  senderDomain,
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
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [picking, setPicking] = useState(false);
  const locked = useRef(false);
  const dirty = draft.saveStatus === "dirty";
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
        composePayload(snapshot, original)
      );
      const result = await client.rpc.mail.saveDraft({
        draft: uploaded,
        mailboxId,
      });
      return { result, uploaded };
    },
    networkMode: "always",
    onError: (cause) => {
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
      setQuoted(false);
      void refresh();
    }
    const sendOperationId = randomUUID();
    setDraft((current) => ({
      ...(restored?.draft ?? current),
      sendOperationId,
      sendUncertain: false,
    }));
    setUncertain(false);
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
      setUncertain(true);
      setError(
        result.errorMessage ||
          "Delivery is still unconfirmed. Tap Check to get the latest status."
      );
      return;
    }
    if (result.status === "failed" || result.status === "canceled") {
      setUncertain(true);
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
  const send = useMutation({
    mutationFn: async (message: ComposeDraft) =>
      await client.rpc.mail.sendMessage({
        mailboxId,
        message: await loadComposeAssets(client, mailboxId, message),
      }),
    networkMode: "always",
    onError: (cause) => {
      if (cause instanceof ComposeAssetError) {
        setError(cause.message);
        return;
      }
      const ambiguous =
        !(
          "status" in cause &&
          typeof cause.status === "number" &&
          cause.status >= 400 &&
          cause.status < 500
        ) ||
        ("data" in cause &&
          typeof cause.data === "object" &&
          cause.data !== null &&
          "deliveryUncertain" in cause.data &&
          cause.data.deliveryUncertain === true);
      setUncertain(ambiguous);
      setError(
        mailErrorMessage(
          cause,
          "Couldn’t confirm delivery. Tap Check to get the latest status."
        )
      );
    },
    onSettled: () => {
      locked.current = false;
    },
    onSuccess: receiveDelivery,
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
    delivery.isFetching;
  const editable =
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
  const submit = () => {
    if (locked.current || busy || uncertain) {
      return;
    }
    if (!onlineManager.isOnline()) {
      setError("You’re offline. Reconnect and tap Send to send this message.");
      return;
    }
    const message = composePayload(draft, original);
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
    send.mutate(parsed.data);
  };
  const persist = save.mutate;
  useEffect(() => {
    const timeout = setTimeout(() => {
      if (!dirty || busy || error || uncertain || locked.current) {
        return;
      }
      locked.current = true;
      persist({ leave: false, snapshot: draft });
    }, 1800);
    return () => {
      clearTimeout(timeout);
    };
  }, [busy, dirty, draft, error, persist, uncertain]);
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
    const saveAndClose = () => {
      locked.current = true;
      setError("");
      persist({ leave: true, snapshot: draft });
    };
    if (save.isError || !onlineManager.isOnline()) {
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
          ...(onlineManager.isOnline()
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
  const rest = Math.min(height * 0.16, 132);
  const offset = useSharedValue(1);
  const start = useSharedValue(1);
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
        Math.min(
          1.35,
          start.value + event.translationY / Math.max(1, rest - top)
        )
      );
    },
  });
  const sheetStyle = useAnimatedStyle(() => ({
    marginTop: top + offset.value * Math.max(0, rest - top),
  }));
  let status = draft.senderAddress || mailboxAddress;
  if (draft.saveStatus === "saved") {
    status = "Draft saved";
  }
  if (save.isPending) {
    status = "Saving…";
  }
  if (send.isPending) {
    status = "Sending…";
  }
  const recipientFields = copy
    ? (["to", "cc", "bcc"] as const)
    : (["to"] as const);
  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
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
          { backgroundColor: colors.background },
          sheetStyle,
        ]}
      >
        <GestureDetector gesture={gesture}>
          <View style={styles.gripArea}>
            <View style={[styles.grip, { backgroundColor: colors.active }]} />
          </View>
        </GestureDetector>
        <View style={styles.header}>
          <IconButton
            name="ChevronDown"
            label={uncertain ? "Close message" : "Save and close draft"}
            disabled={busy}
            onPress={dismiss}
          />
          <View style={styles.fill}>
            <Text
              style={[styles.title, { color: colors.text }]}
              numberOfLines={1}
            >
              {titles[target.kind]}
            </Text>
            <Text
              style={[styles.status, { color: colors.muted }]}
              numberOfLines={1}
            >
              {status}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uncertain ? "Check delivery" : "Send"}
            disabled={busy}
            style={styles.sendTarget}
            onPress={uncertain ? () => void checkDelivery() : submit}
          >
            <View
              style={[
                styles.send,
                { backgroundColor: colors.primary },
                busy && styles.dim,
              ]}
            >
              <Icon
                name={uncertain ? "Search" : "ArrowUp"}
                size={16}
                color={colors.onPrimary}
              />
              <Text style={[styles.title, { color: colors.onPrimary }]}>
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
          {recipientFields.map((field) => (
            <View key={field} style={styles.row}>
              <Text style={[styles.recipient, { color: colors.muted }]}>
                {{ bcc: "Bcc", cc: "Cc", to: "To" }[field]}
              </Text>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"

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
                <IconButton
                  name={copy ? "ChevronUp" : "ChevronDown"}
                  label={copy ? "Hide Cc and Bcc" : "Show Cc and Bcc"}
                  onPress={() => {
                    setCopy(!copy);
                  }}
                />
              ) : null}
            </View>
          ))}
          {copy ? (
            <Text style={[styles.from, { color: colors.muted }]}>
              From {draft.senderAddress || mailboxAddress}
            </Text>
          ) : null}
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
          <TextInput
            accessibilityLabel="Message"

            multiline
            editable={editable}
            placeholder="Write a message"
            placeholderTextColor={colors.muted}
            scrollEnabled={false}
            style={[styles.input, styles.body, { color: colors.text }]}
            value={draft.bodyText}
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
                <Text style={{ color: colors.muted }}>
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
                style={[styles.fill, { color: colors.text }]}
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
        {error ? (
          <Text
            accessibilityRole="alert"
            style={[styles.error, { color: colors.danger }]}
          >
            {error}
          </Text>
        ) : null}
        <View style={[styles.bottom, { paddingBottom: insets.bottom }]}>
          {uncertain ? (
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
          ) : (
            <>
              <IconButton
                label="Attach a file"
                name="Paperclip"
                onPress={() => void attach()}
                disabled={busy}
              />
              <View style={styles.fill} />
              <IconButton
                label="Discard draft"
                name="Trash2"
                disabled={busy}
                color={colors.muted}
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
    lineHeight: 25,
    minHeight: 140,
    paddingTop: 15,
    textAlignVertical: "top",
  },
  bottom: { alignItems: "center", flexDirection: "row", paddingHorizontal: 6 },
  content: { paddingHorizontal: 20, paddingVertical: 8 },
  dim: { opacity: 0.5 },
  error: {
    fontSize: 14,
    lineHeight: 19,
    paddingHorizontal: 20,
    paddingVertical: 8,
  },
  fill: { flex: 1 },
  from: { fontSize: 14, lineHeight: 22 },
  grip: { borderRadius: 3, height: 5, width: 36 },
  gripArea: { alignItems: "center", height: 22, justifyContent: "center" },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    paddingRight: 20,
  },
  input: {
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 0,
    paddingVertical: 8,
  },
  loading: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    gap: 12,
    marginTop: "auto",
    padding: 32,
    paddingBottom: 54,
  },
  overlay: { backgroundColor: "rgba(0,0,0,0.54)", flex: 1 },
  recipient: { fontSize: 14, width: 36 },
  row: { alignItems: "center", flexDirection: "row", gap: 8, minHeight: 50 },
  send: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 12,
  },
  sendTarget: { justifyContent: "center", minHeight: 50 },
  sheet: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    flex: 1,
    overflow: "hidden",
  },
  status: { fontSize: 13, marginTop: 3 },
  subject: { fontSize: 19, fontWeight: "600", marginTop: 4 },
  title: { fontSize: 16, fontWeight: "600" },
});
