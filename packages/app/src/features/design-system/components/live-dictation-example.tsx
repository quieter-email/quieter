"use client";

import { Mic01Icon } from "@hugeicons/core-free-icons";
import { ORPCError } from "@orpc/client";
import {
  createAudioMeter,
  releaseAudioMeter,
  stopStreamTracks,
  toMicrophoneError,
} from "@quieter/app/lib/audio-recorder";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button } from "@quieter/ui/button";
import { ComposerDictationControl } from "@quieter/ui/composer-chrome";
import type { ComposerDictationState } from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { useEffect, useRef, useState } from "react";

/** Meters the microphone in memory. It never records or uploads audio. */
export const LiveDictationExample = () => {
  const [state, setState] = useState<ComposerDictationState | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const session = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      session.current?.abort();
      session.current = null;
    },
    []
  );

  const stop = () => {
    session.current?.abort();
    session.current = null;
    setState(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        trigger.current?.focus({ preventScroll: true });
      }
    });
  };

  const start = async () => {
    if (session.current !== null) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    session.current = controller;
    window.addEventListener("pagehide", stop, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          stop();
        }
      },
      { signal }
    );
    setState({ phase: "starting" });
    try {
      if (!window.isSecureContext) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Open this page using a secure connection to access your microphone.",
        });
      }
      if (
        typeof navigator.mediaDevices?.getUserMedia !== "function" ||
        typeof AudioContext === "undefined"
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Microphone levels aren't available in this browser.",
        });
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The permission prompt can outlive a cancel or an unmount.
      if (signal.aborted) {
        stopStreamTracks(stream);
        return;
      }
      signal.addEventListener("abort", () => {
        stopStreamTracks(stream);
      });
      for (const track of stream.getAudioTracks()) {
        track.addEventListener(
          "ended",
          () => {
            stop();
            toastError(
              new ORPCError("BAD_REQUEST", {
                message: "Your microphone disconnected. Please try again.",
              })
            );
          },
          { signal }
        );
      }
      const meter = createAudioMeter(stream);
      signal.addEventListener("abort", () => {
        releaseAudioMeter(meter);
      });
      await meter.context.resume();
      if (!signal.aborted) {
        setState({ analyser: meter.analyser, phase: "recording" });
      }
    } catch (error) {
      if (!signal.aborted) {
        stop();
        toastError(toMicrophoneError(error), {
          boundary: "design-system-microphone",
        });
      }
    }
  };

  return (
    <>
      {state === null ? (
        <Button
          className="w-36"
          ref={trigger}
          onClick={() => {
            void start();
          }}
          variant="secondary"
        >
          <Icon aria-hidden icon={Mic01Icon} />
          Try it live
        </Button>
      ) : (
        <ComposerDictationControl
          onCancel={stop}
          onFinish={stop}
          state={state}
        />
      )}
      <Text size="caption" tone="muted">
        Uses your microphone. Audio is never recorded or sent.
      </Text>
    </>
  );
};
