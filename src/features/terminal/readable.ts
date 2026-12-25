import { createRoot, createSignal } from "solid-js";

const KEY = "tenhand.readableTerminals";

const parse = (raw: string | null): string[] => {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

/** The tabs Claude may read without asking, until Tenhand closes. Shared by all windows. */
export const readable = createRoot(() => {
  const [ids, setIds] = createSignal(parse(localStorage.getItem(KEY)));
  const save = (next: string[]) => {
    setIds(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };
  addEventListener("storage", (e) => e.key === KEY && setIds(parse(e.newValue)));
  return {
    has: (id: string) => ids().includes(id),
    allow: (id: string) => ids().includes(id) || save([...ids(), id]),
    stop: (id: string) => ids().includes(id) && save(ids().filter((other) => other !== id)),
    clear: () => save([]),
  };
});
