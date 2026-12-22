import { createRoot, createSignal } from "solid-js";

const KEY = "tenhand.session.collapsed";

function load(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** The sessions whose subsessions are folded away in the sidebar. */
export const collapsed = createRoot(() => {
  const [ids, setIds] = createSignal(load());
  return {
    has: (id: string) => ids().includes(id),
    toggle: (id: string) => {
      setIds((list) => (list.includes(id) ? list.filter((other) => other !== id) : [...list, id]));
      localStorage.setItem(KEY, JSON.stringify(ids()));
    },
  };
});
