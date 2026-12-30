import { createRoot, createSignal } from "solid-js";

const parse = (raw: string | null): string[] => {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

/** Marks on tabs until Tenhand closes, shared by all windows. */
const tabMarks = (key: string) =>
  createRoot(() => {
    const [ids, setIds] = createSignal(parse(localStorage.getItem(key)));
    const save = (next: string[]) => {
      setIds(next);
      localStorage.setItem(key, JSON.stringify(next));
    };
    addEventListener("storage", (e) => e.key === key && setIds(parse(e.newValue)));
    return {
      has: (id: string) => ids().includes(id),
      add: (id: string) => ids().includes(id) || save([...ids(), id]),
      stop: (id: string) => ids().includes(id) && save(ids().filter((other) => other !== id)),
      clear: () => save([]),
    };
  });

/** The tabs Claude may read without asking. */
export const readable = tabMarks("tenhand.readableTerminals");

/** The tabs in which a line of Claude's waits for you to run it. */
export const filledIn = tabMarks("tenhand.filledTerminals");
