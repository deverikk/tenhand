import { createSignal } from "solid-js";
import { ownWords } from "./linkedText";
import type { Turn } from "./messages";

/** What the user wrote in a session, newest first, each once in a row. */
export function sentMessages(turns: readonly Turn[]): string[] {
  const sent = turns.flatMap((turn) => [
    ownWords(turn.prompt),
    ...turn.items.flatMap((item) => (item.kind === "prompt" ? [ownWords(item.text)] : [])),
  ]);
  return sent.filter((text, i) => text.trim() && text !== sent[i + 1]).reverse();
}

/** Goes back through sent messages in the message box, and to what was being written. */
export function createRecall(options: { text(): string; setText(text: string): void; sent(): string[] }) {
  const [place, setPlace] = createSignal<{ at: number; kept: string; list: string[] } | null>(null);
  const show = (next: { at: number; kept: string; list: string[] }) => {
    setPlace(next);
    options.setText(next.list[next.at]);
  };
  const leave = () => {
    const now = place();
    if (!now) return false;
    setPlace(null);
    options.setText(now.kept);
    return true;
  };
  return {
    active: () => place() !== null,
    /** The draft that waits while an earlier message is shown. */
    kept: () => place()?.kept ?? null,
    label: () => {
      const now = place();
      return now && `${now.at + 1} of ${now.list.length}`;
    },
    earlier(): boolean {
      const now = place();
      const list = now?.list ?? options.sent();
      if (!list.length) return false;
      if (!now) show({ at: 0, kept: options.text(), list });
      else if (now.at + 1 < list.length) show({ ...now, at: now.at + 1 });
      return true;
    },
    later(): boolean {
      const now = place();
      if (!now) return false;
      if (now.at === 0) return leave();
      show({ ...now, at: now.at - 1 });
      return true;
    },
    leave,
    /** An earlier message that is changed with nothing waiting is the new draft. */
    edited() {
      if (place()?.kept === "") setPlace(null);
    },
    /** Gives back the waiting draft once the message shown has gone. */
    sent() {
      const kept = place()?.kept ?? "";
      setPlace(null);
      return kept;
    },
  };
}

export type Recall = ReturnType<typeof createRecall>;
