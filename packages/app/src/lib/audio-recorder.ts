import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { useCallback, useEffect, useRef, useState } from "react";

export type AudioRecorderRecording = {
  blob: Blob;
  durationMs: number;
  mimeType: string;
};

const recordingMimeTypes = [
  "audio/webm;codecs=opus",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/ogg;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
];

export const stopStreamTracks = (stream: MediaStream) => {
  for (const track of stream.getTracks()) {
    track.stop();
  }
};

type AudioMeter = {
  context: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
};

type RecordingSession = {
  kind: "recording" | "stopping" | "cancelled";
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startedAt: number;
  meter: AudioMeter | null;
  completion: {
    resolve: (recording: AudioRecorderRecording) => void;
    reject: (error: Error) => void;
  } | null;
};

type RecorderSession = { kind: "starting" } | RecordingSession;

const closeAudioContext = async (context: AudioContext) => {
  if (context.state === "closed") {
    return;
  }
  try {
    await context.close();
  } catch (error) {
    toastError(error, { boundary: "audio-meter-close" });
  }
};

export const releaseAudioMeter = (meter: AudioMeter) => {
  meter.source.disconnect();
  meter.analyser.disconnect();
  void closeAudioContext(meter.context);
};

export const createAudioMeter = (stream: MediaStream): AudioMeter => {
  const context = new AudioContext();
  try {
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    return { analyser, context, source };
  } catch (error) {
    void closeAudioContext(context);
    throw error;
  }
};

const releaseRecording = (session: RecordingSession) => {
  stopStreamTracks(session.stream);
  if (session.meter !== null) {
    releaseAudioMeter(session.meter);
    session.meter = null;
  }
};

const microphoneErrorMessages = new Map([
  ["AbortError", "Microphone startup was interrupted. Please try again."],
  [
    "NotAllowedError",
    "Allow microphone access in your browser and device settings, then try again.",
  ],
  ["NotFoundError", "Connect or enable a microphone, then try again."],
  [
    "NotReadableError",
    "Check your microphone and close other apps using it, then try again.",
  ],
  [
    "NotSupportedError",
    "This browser cannot record audio. Try another browser.",
  ],
  [
    "SecurityError",
    "Allow microphone access in your browser and device settings, then try again.",
  ],
]);

/** Explains microphone startup failures the user can fix. */
export const toMicrophoneError = (error: unknown) => {
  const message =
    error instanceof DOMException
      ? microphoneErrorMessages.get(error.name)
      : undefined;
  return message === undefined
    ? error
    : new ORPCError("BAD_REQUEST", { message });
};

export const useAudioRecorder = () => {
  const [phase, setPhase] = useState<"idle" | "starting" | "recording">("idle");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const sessionRef = useRef<RecorderSession | null>(null);
  const mountedRef = useRef(true);

  const cancel = useCallback(() => {
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session !== null && session.kind !== "starting") {
      session.kind = "cancelled";
      session.completion?.reject(
        new DOMException("Recording cancelled.", "AbortError")
      );
      session.completion = null;
      releaseRecording(session);
      if (session.recorder.state !== "inactive") {
        session.recorder.stop();
      }
    }
    if (mountedRef.current) {
      setPhase("idle");
      setAnalyser(null);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancel();
    };
  }, [cancel]);

  const preferredMimeType =
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
      ? recordingMimeTypes.find((type) => MediaRecorder.isTypeSupported(type))
      : undefined;
  const isSupported = preferredMimeType !== undefined;

  const start = useCallback(async () => {
    if (!mountedRef.current || sessionRef.current !== null) {
      return;
    }
    if (typeof window !== "undefined" && !window.isSecureContext) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Open the app using a secure connection to access your microphone.",
      });
    }
    if (preferredMimeType === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message: "This browser cannot record audio. Try another browser.",
      });
    }
    const starting: RecorderSession = { kind: "starting" };
    sessionRef.current = starting;
    setPhase("starting");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (sessionRef.current !== starting || !mountedRef.current) {
        stopStreamTracks(stream);
        return;
      }
      const recorder = new MediaRecorder(stream, {
        mimeType: preferredMimeType,
      });
      const session: RecordingSession = {
        chunks: [],
        completion: null,
        kind: "recording",
        meter: null,
        recorder,
        startedAt: Date.now(),
        stream,
      };
      sessionRef.current = session;
      try {
        const meter = createAudioMeter(stream);
        session.meter = meter;
        setAnalyser(meter.analyser);
        void (async () => {
          try {
            await meter.context.resume();
          } catch {
            if (session.meter === meter) {
              releaseAudioMeter(meter);
              session.meter = null;
              if (sessionRef.current === session) {
                setAnalyser(null);
              }
            }
          }
        })();
      } catch {
        // Recording still works without the level meter.
      }
      recorder.ondataavailable = (event) => {
        if (session.kind !== "cancelled" && event.data.size > 0) {
          session.chunks.push(event.data);
        }
      };
      recorder.onstop = () => {
        releaseRecording(session);
        if (sessionRef.current === session) {
          sessionRef.current = null;
          setPhase("idle");
          setAnalyser(null);
        }
        const { completion } = session;
        session.completion = null;
        if (completion === null || session.kind === "cancelled") {
          return;
        }
        const mimeType =
          recorder.mimeType ||
          session.chunks.find((chunk) => chunk.type.length > 0)?.type;
        if (!mimeType) {
          completion.reject(
            new ORPCError("BAD_REQUEST", {
              message: "This audio format is not supported.",
            })
          );
          return;
        }
        completion.resolve({
          blob: new Blob(session.chunks, { type: mimeType }),
          durationMs: Date.now() - session.startedAt,
          mimeType,
        });
      };
      recorder.addEventListener("error", () => {
        const error = new Error("Audio recording failed.");
        const { completion } = session;
        completion?.reject(error);
        session.completion = null;
        if (sessionRef.current === session) {
          cancel();
          if (completion === null) {
            toastError(error, { boundary: "audio-recorder" });
          }
        } else {
          releaseRecording(session);
        }
      });
      recorder.start();
      setPhase("recording");
    } catch (error) {
      if (stream !== null) {
        stopStreamTracks(stream);
      }
      const { current } = sessionRef;
      if (
        current !== starting &&
        (current === null ||
          current.kind === "starting" ||
          current.stream !== stream)
      ) {
        return;
      }
      cancel();
      throw toMicrophoneError(error);
    }
  }, [cancel, preferredMimeType]);

  const stop = useCallback(async (): Promise<AudioRecorderRecording> => {
    const session = sessionRef.current;
    if (session === null || session.kind !== "recording") {
      throw new Error("No recording is active.");
    }
    session.kind = "stopping";
    setPhase("idle");
    setAnalyser(null);
    // The stop event follows the encoder's final data event.
    // oxlint-disable-next-line promise/avoid-new
    return await new Promise((resolve, reject) => {
      session.completion = { reject, resolve };
      try {
        session.recorder.stop();
        releaseRecording(session);
      } catch (error) {
        session.completion = null;
        cancel();
        reject(
          error instanceof Error
            ? error
            : new Error("Audio recording failed.", { cause: error })
        );
      }
    });
  }, [cancel]);

  return {
    analyser,
    cancel,
    isRecording: phase === "recording",
    isStarting: phase === "starting",
    isSupported,
    start,
    stop,
  };
};
