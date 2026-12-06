"use client";

import type { BulkMailJob } from "@quieter/mail/bulk-jobs";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

const seenJobsChangeEvent = "quieter:seen-bulk-mail-jobs-change";
const volatileSeenJobs = new Map<string, string>();

const readSeenJobs = (key: string) => {
  try {
    return volatileSeenJobs.get(key) ?? window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};

const subscribeToSeenJobs = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener(seenJobsChangeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(seenJobsChangeEvent, onChange);
  };
};

export const useBulkMailActivity = ({
  focusedJobId,
  jobs,
  mailboxId,
}: {
  focusedJobId?: string | null;
  jobs: readonly BulkMailJob[];
  mailboxId: string | null;
}) => {
  const storageKey =
    mailboxId === null ? null : `quieter:seen-bulk-mail-jobs:${mailboxId}`;
  const seenJobs = useSyncExternalStore(
    subscribeToSeenJobs,
    () => (storageKey === null ? "" : readSeenJobs(storageKey)),
    () => ""
  );
  const [session, setSession] = useState<{
    mailboxId: string;
    seenJobs: string;
  } | null>(null);
  const openSession = session?.mailboxId === mailboxId ? session : null;
  if (session !== openSession) {
    setSession(null);
  }
  const seenBeforeOpening = openSession?.seenJobs ?? seenJobs;
  const activityJobs = useMemo(() => {
    const seenIds = new Set(seenBeforeOpening.split(","));
    return jobs.filter(
      (job) =>
        job.status !== "completed" ||
        job.id === focusedJobId?.trim() ||
        !seenIds.has(job.id)
    );
  }, [focusedJobId, jobs, seenBeforeOpening]);

  useEffect(() => {
    if (openSession === null || storageKey === null) {
      return;
    }
    const previous = readSeenJobs(storageKey);
    const seenIds = new Set(previous.split(",").filter(Boolean));
    for (const job of activityJobs) {
      if (job.status === "completed") {
        seenIds.add(job.id);
      }
    }
    const next = [...seenIds].join(",");
    if (next === previous) {
      return;
    }
    try {
      window.localStorage.setItem(storageKey, next);
      volatileSeenJobs.delete(storageKey);
    } catch {
      volatileSeenJobs.set(storageKey, next);
    }
    window.dispatchEvent(new Event(seenJobsChangeEvent));
  }, [activityJobs, openSession, storageKey]);

  return {
    activityJobs,
    activityOpen: openSession !== null,
    setActivityOpen: (open: boolean) => {
      if (!open || mailboxId === null || storageKey === null) {
        setSession(null);
      } else if (openSession === null) {
        setSession({ mailboxId, seenJobs: readSeenJobs(storageKey) });
      }
    },
  };
};
