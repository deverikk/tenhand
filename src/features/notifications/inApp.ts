import { createSignal } from "solid-js";
import type { ToastReply, ToastText } from "./toasts";

const MAX_SHOWN = 3;

export interface InAppToast extends ToastText {
  id: string;
  sessionId: string;
  kind: "finished" | "failed" | "permission" | "address" | "github" | "card" | "limit";
  requestId?: string;
  url?: string;
  target?: string;
  actions?: { label: string; target: string }[];
  reply?: ToastReply;
  approvable?: boolean;
  aboutApp?: boolean;
}

export function createInAppToasts() {
  const [list, setList] = createSignal<InAppToast[]>([]);
  const drop = (gone: (toast: InAppToast) => boolean) => setList((all) => all.filter((toast) => !gone(toast)));

  return {
    list,
    add(toast: Omit<InAppToast, "id">) {
      setList((all) => {
        const next = [...all, { ...toast, id: crypto.randomUUID() }];
        // Passing news makes room first: a waiting permission stays until it is handled.
        while (next.length > MAX_SHOWN) {
          const oldest = next.findIndex(
            (t) =>
              t.kind === "finished" ||
              t.kind === "limit" ||
              t.kind === "address" ||
              t.kind === "github" ||
              (t.kind === "card" && !t.urgent),
          );
          next.splice(oldest === -1 ? 0 : oldest, 1);
        }
        return next;
      });
    },
    dismiss: (id: string) => drop((toast) => toast.id === id),
    forSession: (sessionId: string) => drop((toast) => toast.sessionId === sessionId),
    answered: (requestId: string) => drop((toast) => toast.requestId === requestId),
    ended: (sessionId: string) => drop((toast) => toast.sessionId === sessionId && toast.kind === "permission"),
    dropPermissions: () => drop((toast) => toast.kind === "permission"),
  };
}

export type InAppToasts = ReturnType<typeof createInAppToasts>;
