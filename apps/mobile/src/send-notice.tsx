import { Text, useColors } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import type { ComposeDelivery } from "./compose-model";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";

export const SendNotice = ({
  client,
  delivery,
  mailboxAddress,
  visible,
  bottom,
  close,
  restore,
}: {
  client: MobileClient;
  delivery: ComposeDelivery;
  mailboxAddress: string;
  visible: boolean;
  bottom: number;
  close: () => void;
  restore: (draftId: string) => void;
}) => {
  const colors = useColors();
  const { mailboxId, sendOperationId, remainingMs } = delivery;
  const [expiresAt, setExpiresAt] = useState(() =>
    delivery.canUndo && remainingMs > 0 ? Date.now() + remainingMs : null
  );
  const canUndo = expiresAt !== null;
  const undoStarted = useRef(false);
  const refresh = async () => {
    await Promise.all([
      client.queryClient.invalidateQueries({ queryKey: ["mail", mailboxId] }),
      client.queryClient.invalidateQueries({
        queryKey: ["reminders", mailboxId],
      }),
      client.queryClient.invalidateQueries(
        client.orpc.reminders.dueSummary.queryOptions({ input: { mailboxId } })
      ),
      client.queryClient.invalidateQueries(
        client.orpc.scheduledSends.list.queryOptions({ input: { mailboxId } })
      ),
    ]);
  };
  const undo = useMutation({
    mutationFn: async () =>
      await client.rpc.mail.undoSend(
        { mailboxId, sendOperationId },
        { signal: AbortSignal.timeout(15_000) }
      ),
    networkMode: "always",
    onSettled: () => {
      void refresh();
    },
  });
  const undoSend = () => {
    if (expiresAt === null || Date.now() >= expiresAt || undoStarted.current) {
      return;
    }
    undoStarted.current = true;
    undo.mutate(undefined, {
      onError: (error) => {
        setExpiresAt(null);
        Alert.alert(
          "Couldn’t confirm undo",
          mailErrorMessage(error, "Checking whether the message was sent.")
        );
      },
    });
  };
  const completeUndo = useEffectEvent(() => {
    const result = undo.data;
    if (!result) {
      return;
    }
    if (result.draftId) {
      restore(result.draftId);
    } else {
      Alert.alert(
        "Send undone",
        result.status === "abandoned"
          ? "Check Drafts for your message."
          : "Your message hasn’t returned to Drafts yet."
      );
    }
    close();
  });
  useEffect(() => {
    if (undo.isSuccess) {
      completeUndo();
    }
  }, [undo.isSuccess]);
  const undoActive = undo.isPending || undo.isSuccess;
  const held = useQuery(
    client.orpc.mail.getHeldSend.queryOptions({
      enabled: !canUndo && delivery.status !== "accepted" && !undoActive,
      input: { mailboxId, sendOperationId },
      refetchInterval: (query) => {
        const { data, dataUpdateCount } = query.state;
        if (
          dataUpdateCount >= 10 ||
          !data ||
          (data.status !== "held" &&
            data.status !== "dispatching" &&
            data.status !== "preparing")
        ) {
          return false;
        }
        return Math.min(15_000, 1000 * 2 ** dataUpdateCount);
      },
    })
  );
  const { status, errorMessage, draftId } = held.data ?? delivery;
  const finish = useEffectEvent(() => {
    if (status === "failed") {
      Alert.alert(
        "Message couldn’t be sent",
        errorMessage || "Review your message before trying again."
      );
    } else if (status === "canceled") {
      Alert.alert(
        "Send canceled",
        draftId
          ? "Your message is back in Drafts."
          : (errorMessage ?? undefined)
      );
    } else if (status !== "accepted") {
      Alert.alert(
        "Delivery unconfirmed",
        errorMessage ||
          "This message may still be sent. Check Sent before trying again."
      );
    }
    void refresh();
    close();
  });
  const missing = held.isError || held.data === null;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (expiresAt !== null) {
      timer = setTimeout(
        () => {
          setExpiresAt(null);
        },
        Math.max(0, expiresAt - Date.now())
      );
    } else if (!undoActive) {
      if (
        missing ||
        status === "failed" ||
        status === "canceled" ||
        status === "uncertain"
      ) {
        finish();
      } else {
        // Restart on each poll so only a stalled request or exhausted checks time out.
        timer = setTimeout(
          () => {
            finish();
          },
          status === "accepted" ? 2400 : 30_000
        );
      }
    }
    return () => {
      clearTimeout(timer);
    };
  }, [
    status,
    expiresAt,
    undoActive,
    missing,
    held.dataUpdatedAt,
    held.fetchStatus,
  ]);
  if (!visible) {
    return null;
  }
  const pendingText = undo.isPending ? "Undoing send…" : "Sending…";
  return (
    <View
      style={[
        styles.notice,
        {
          backgroundColor: colors.floating,
          borderColor: colors.border,
          bottom,
        },
      ]}
    >
      <View style={styles.description}>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>
          {status === "accepted" ? "Message sent" : pendingText}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[styles.address, { color: colors.muted }]}
        >
          {mailboxAddress}
        </Text>
      </View>
      {canUndo && !undo.isPending ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Undo send from ${mailboxAddress}`}
          onPress={undoSend}
          style={styles.button}
        >
          <Text style={[styles.label, { color: colors.primary }]}>Undo</Text>
        </Pressable>
      ) : null}
    </View>
  );
};
const styles = StyleSheet.create({
  address: { fontSize: 13 },
  button: { justifyContent: "center", minHeight: 50, paddingHorizontal: 12 },
  description: { flex: 1, paddingVertical: 8 },
  label: { fontSize: 15, fontWeight: "500" },
  notice: {
    alignItems: "center",
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 5px 16px rgba(0,0,0,0.10)",
    flexDirection: "row",
    justifyContent: "space-between",
    left: 20,
    minHeight: 52,
    paddingLeft: 18,
    paddingRight: 6,
    position: "absolute",
    right: 20,
  },
});
