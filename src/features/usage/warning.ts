import { createRoot, createSignal } from "solid-js";
import { nearLimit, type NearLimit } from "./limits";

const DISMISSED_KEY = "tenhand.limitWarningDismissed";

const keyOf = ({ id, resetsAt }: NearLimit) => `${id}@${resetsAt}`;

export const warning = createRoot(() => {
  const [near, setNear] = createSignal<NearLimit | null>(null);
  const [dismissed, setDismissed] = createSignal(localStorage.getItem(DISMISSED_KEY));
  return {
    shown(now: number) {
      const limit = near();
      return limit && limit.resetsAt > now && keyOf(limit) !== dismissed() ? limit : null;
    },
    follow: (info: Parameters<typeof nearLimit>[0]) => void setNear(nearLimit(info)),
    dismiss(limit: NearLimit) {
      localStorage.setItem(DISMISSED_KEY, keyOf(limit));
      setDismissed(keyOf(limit));
    },
  };
});
