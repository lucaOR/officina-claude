import { readLocal, writeLocal } from "./storage.mjs";

/** The storage key of a dismissed proposal: the id of the job that produced it. */
export const dismissedKey = (jobId) => `sddflow:dismissed:${jobId}`;

export const isDismissed = (jobId) => readLocal(dismissedKey(jobId)) === "1";

export function dismiss(jobId) {
  writeLocal(dismissedKey(jobId), "1");
}

/** Which of these jobs the owner has dismissed. */
export const loadDismissed = (jobIds) => new Set(jobIds.filter(isDismissed));
