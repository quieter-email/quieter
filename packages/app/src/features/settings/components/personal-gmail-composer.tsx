"use client";

import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterInputs } from "@quieter/orpc";
import { Button } from "@quieter/ui/button";
import {
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@quieter/ui/dialog";
import { Field, FieldLabel, FieldControl } from "@quieter/ui/field";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { toast } from "@quieter/ui/toast";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";

const recipient = z.email().max(254);

type Message = RouterInputs["mail"]["personalInboxCompose"];

export const PersonalGmailComposer = ({
  scope,
  onBack,
}: {
  scope: RouterInputs["mail"]["personalInboxList"];
  onBack: () => void;
}) => {
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [review, setReview] = useState<Message | null>(null);
  const bodyId = useId();
  const compose = useMutation(
    orpc.mail.personalInboxCompose.mutationOptions({
      gcTime: 0,
      mutationKey: ["personal-inbox", "compose", scope.mailboxId, scope.epoch],
      onError: (error) => {
        toastError(error, {
          boundary: "personal-gmail-compose",
          confirmationGuidance: "Check Sent and Drafts before trying again.",
        });
      },
      onSuccess: ({ action }) => {
        toast.success(action === "send" ? "Message sent." : "Draft saved.");
        onBack();
      },
      retry: false,
    })
  );
  const prepare = (action: Message["action"]) => {
    setReview({
      ...scope,
      action,
      body: body.trim(),
      confirmed: true,
      requestId: crypto.randomUUID(),
      subject: subject.trim(),
      to: to.trim(),
    });
  };
  const validRecipient = recipient.safeParse(to.trim()).success;
  const incomplete = !validRecipient || !subject.trim() || !body.trim();
  if (review) {
    const send = review.action === "send";
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {send ? "Send this message?" : "Save this draft?"}
          </DialogTitle>
          <DialogDescription>
            {send
              ? "Gmail will send this message immediately. You cannot undo the send."
              : "This will save a draft in your real Gmail account."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody
          className="min-h-0 overflow-y-auto wrap-anywhere"
          spacing="3"
        >
          <Text size="sm">
            To <bdi>{review.to}</bdi>
          </Text>
          <Text weight="medium">{review.subject}</Text>
          <Text size="sm" className="whitespace-pre-wrap">
            {review.body}
          </Text>
          {compose.isError && (
            <Text tone="destructive" role="alert">
              Check Sent and Drafts before starting another message.
            </Text>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={compose.isPending}
            onClick={() => {
              if (compose.isError) {
                onBack();
              } else {
                setReview(null);
              }
            }}
          >
            {compose.isError ? "Back to inbox" : "Edit"}
          </Button>
          {!compose.isError && (
            <Button
              pending={compose.isPending}
              onClick={() => {
                compose.mutate(review);
              }}
            >
              {send ? "Send now" : "Save draft"}
            </Button>
          )}
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>New message</DialogTitle>
        <DialogDescription>
          Review before sending or saving. Closing this window discards unsaved
          text.
        </DialogDescription>
      </DialogHeader>
      <DialogBody spacing="3" className="min-h-0 overflow-y-auto">
        <Field>
          <FieldLabel>To</FieldLabel>
          <FieldControl
            type="email"
            placeholder="One email address"
            value={to}
            maxLength={254}
            onValueChange={setTo}
          />
          {!validRecipient && to.trim() && (
            <Text tone="muted" size="caption">
              Enter one valid email address.
            </Text>
          )}
        </Field>
        <Field>
          <FieldLabel>Subject</FieldLabel>
          <FieldControl
            value={subject}
            maxLength={255}
            onValueChange={setSubject}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={bodyId}>Message</FieldLabel>
          <Textarea
            id={bodyId}
            value={body}
            rows={6}
            maxLength={24_000}
            onChange={(event) => {
              setBody(event.target.value);
            }}
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onBack}>
          Cancel
        </Button>
        <Button
          variant="secondary"
          disabled={incomplete}
          onClick={() => {
            prepare("save");
          }}
        >
          Review draft
        </Button>
        <Button
          disabled={incomplete}
          onClick={() => {
            prepare("send");
          }}
        >
          Review send
        </Button>
      </DialogFooter>
    </>
  );
};
