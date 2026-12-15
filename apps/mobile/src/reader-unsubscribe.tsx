import type { MessageListItem } from "@quieter/mail/messages";
import {
  getMessageUnsubscribeTarget,
  messageUnsubscribeLabels,
} from "@quieter/mail/unsubscribe";
import { Text, useColors } from "@quieter/ui-native";
import { useMutation } from "@tanstack/react-query";
import { Alert, Linking, Pressable } from "react-native";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";

export const ReaderUnsubscribe = ({
  client,
  mailboxId,
  message,
}: {
  client: MobileClient;
  mailboxId: string;
  message: MessageListItem;
}) => {
  const colors = useColors();
  const target = getMessageUnsubscribeTarget(message);
  const request = useMutation({
    mutationFn: async () => {
      if (!target) {
        return null;
      }
      if (target.kind === "url") {
        const url = new URL(target.url);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          throw new Error("Invalid link");
        }
        await Linking.openURL(url.href);
        return null;
      }
      return await client.rpc.mail.unsubscribeFromMessage({
        mailboxId,
        messageId: message.id,
      });
    },
    mutationKey: ["mail", mailboxId, "unsubscribe", message.id],
    networkMode: "always",
    onSettled: () => {
      if (target?.kind !== "url") {
        void client.queryClient.invalidateQueries({
          queryKey: ["mail", mailboxId],
        });
      }
    },
  });
  if (message.unsubscribeStatus === "requested" || request.data) {
    return (
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
        Unsubscribe requested
      </Text>
    );
  }
  if (!target) {
    return null;
  }
  const label = messageUnsubscribeLabels[target.kind];
  return (
    <>
      <Pressable
        accessibilityRole={target.kind === "url" ? "link" : "button"}
        accessibilityState={{ disabled: request.isPending }}
        disabled={request.isPending}
        onPress={() => {
          if (target.kind !== "request") {
            request.mutate();
            return;
          }
          Alert.alert(
            "Unsubscribe?",
            "Send a request to stop receiving messages from this mailing list?",
            [
              { style: "cancel", text: "Cancel" },
              {
                onPress: () => {
                  request.mutate();
                },
                text: label,
              },
            ]
          );
        }}
        style={({ pressed }) => ({
          justifyContent: "center",
          minHeight: 48,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text style={{ color: colors.accent, fontSize: 14 }}>
          {request.isPending ? "Working…" : label}
        </Text>
      </Pressable>
      {request.isError && (
        <Text accessibilityRole="alert" style={{ color: colors.danger }}>
          {mailErrorMessage(request.error)}
        </Text>
      )}
    </>
  );
};
