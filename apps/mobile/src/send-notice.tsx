import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import type { ComposeDelivery } from "./compose-model";
import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { useColors } from "./ui";

export const SendNotice = ({
  client,
  delivery,
  bottom,
  close,
  restore,
}: {
  client: MobileClient;
  delivery: ComposeDelivery;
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
  const refresh = async () => {
    await client.queryClient.invalidateQueries({
      queryKey: ["mail", mailboxId],
    });
  };
  const undo = useMutation({
    ...client.orpc.mail.undoSend.mutationOptions(),
    onError: (error) => {
      Alert.alert(
        "Couldn’t undo send",
        mailErrorMessage(error, "Check Sent before sending again.")
      );
    },
    onSettled: refresh,
    onSuccess: (result) => {
      if (result.draftId) {
        restore(result.draftId);
      } else {
        Alert.alert("Send undone", "Check Drafts for your message.");
      }
      close();
    },
  });
  const held = useQuery(
    client.orpc.mail.getHeldSend.queryOptions({
      enabled: !canUndo && delivery.status !== "accepted" && !undo.isPending,
      input: { mailboxId, sendOperationId },
      refetchInterval: (query) => {
        const { data, dataUpdateCount } = query.state;
        if (
          dataUpdateCount >= 10 ||
          !data ||
          (data.status !== "held" && data.status !== "dispatching")
        ) {
          return false;
        }
        return Math.min(15_000, 1000 * 2 ** dataUpdateCount);
      },
    })
  );
  const status = held.data?.status ?? delivery.status;
  const finish = useEffectEvent(() => {
    void refresh();
    close();
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (expiresAt !== null) {
      timer = setTimeout(
        () => {
          setExpiresAt(null);
        },
        Math.max(0, expiresAt - Date.now())
      );
    } else if (!undo.isPending) {
      if (status === "failed" || status === "canceled") {
        if (status === "failed") {
          Alert.alert(
            "Message couldn’t be sent",
            "Review the message in Sent before trying again."
          );
        }
        finish();
      } else {
        timer = setTimeout(
          () => {
            finish();
          },
          status === "accepted" ? 2400 : 15_000
        );
      }
    }
    return () => {
      clearTimeout(timer);
    };
  }, [status, expiresAt, undo.isPending]);
  const pendingText = undo.isPending ? "Undoing send…" : "Sending…";
  return (
    <View style={[styles.notice, { backgroundColor: colors.control, bottom }]}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>
        {status === "accepted" ? "Message sent" : pendingText}
      </Text>
      {canUndo && !undo.isPending ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (Date.now() >= expiresAt) {
              setExpiresAt(null);
              return;
            }
            undo.mutate({ mailboxId, sendOperationId });
          }}
          style={styles.button}
        >
          <Text style={[styles.label, { color: colors.primary }]}>Undo</Text>
        </Pressable>
      ) : null}
    </View>
  );
};
const styles = StyleSheet.create({
  button: { justifyContent: "center", minHeight: 50, paddingHorizontal: 12 },
  label: { fontSize: 16, fontWeight: "600" },
  notice: {
    alignItems: "center",
    borderRadius: 18,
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
