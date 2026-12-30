import { invoke } from "@tauri-apps/api/core";
import { batch, createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { storedSettings } from "../../core";
import { modelId, projectSettings, sessionIds, sessionLimit, sessionPhaseOf } from "../session";
import { claudeAccounts } from "../accounts/store";
import { plan } from "../usage";
import { board, type Card } from "./cards";
import { now as clock } from "./clock";
import { columnFor } from "./columns";
import { gate } from "./gate";
import { covers, hasRoom, holdsNow, parseQueueSettings, type QueuedCard, type QueuedStart } from "./line";

/** The cards of every project that wait to start, and what they wait for. */
export const queue = createRoot(() => {
  const settings = storedSettings("tenhand.board.queue", parseQueueSettings);
  const [line, setLine] = createSignal<QueuedCard[]>([]);
  // Cards being started, with their new sessions; they count before the session says it works.
  const [launching, setLaunching] = createSignal<ReadonlyMap<number, string>>(new Map());
  // Paid usage beyond the plan keeps going past a used-up limit.
  const [paidUsage, setPaidUsage] = createSignal(false);
  const [goingOn, setGoingOn] = createSignal<{ carryOn: number; inLine: number } | null>(null);
  const skipped = new Set<number>();

  const now = () => Math.max(clock(), plan.now());
  const waits = createMemo(() => sessionIds().flatMap((id) => sessionLimit(id) ?? []));
  // Cards start with the account in use, so another one's limit doesn't hold them.
  const waitsHere = createMemo(() =>
    sessionIds()
      .filter((id) => claudeAccounts.ofSession(id) === claudeAccounts.inUse())
      .flatMap((id) => sessionLimit(id) ?? []),
  );
  const holds = createMemo(() => (paidUsage() ? [] : holdsNow(plan.usage(), waitsHere(), now())));

  const running = createMemo(() => {
    const working = sessionIds().filter((id) => {
      const phase = sessionPhaseOf(id);
      return columnFor(phase) === "running" && !(phase?.kind === "running" && phase.sleeping);
    });
    const checking = gate.cards().map((card) => card.sessionId);
    return new Set([...working, ...checking, ...launching().values()]).size;
  });
  const room = () => hasRoom(running(), settings.value().atOnce);
  const holdOn = (card: Card, project = board.project()) => {
    const held = holds();
    if (!held.length) return null;
    const model = modelId(card.model ?? projectSettings.of(project).model);
    return held.find((hold) => covers(hold, model)) ?? null;
  };

  // Cards that were working when the limit was reached go before the line.
  const resuming = () => waits().some((wait) => wait.ended && !wait.held && wait.until <= now());
  const next = createMemo(() => {
    if (!settings.value().starting || !room() || resuming()) return null;
    const free = ({ card, project }: QueuedCard) =>
      !launching().has(card.id) && !skipped.has(card.id) && !holdOn(card, project);
    return line().find(free) ?? null;
  });

  let carryOn = 0;
  createEffect<boolean>((held) => {
    const holding = holds().length > 0;
    if (holding) {
      if (waits().every((wait) => wait.until > Date.now())) carryOn = waits().length;
      setGoingOn(null);
    } else if (held && settings.value().starting && (carryOn || line().length)) {
      setGoingOn({ carryOn, inLine: line().length });
      carryOn = 0;
    }
    return holding;
  }, false);

  // Only the latest answer counts, so a card that just left the line can't come back from an older one.
  let asked = 0;
  const refresh = async () => {
    const mine = ++asked;
    const found = await invoke<QueuedCard[]>("queued_cards", { open: board.project() || null });
    if (mine === asked) setLine(found);
  };

  return {
    settings,
    now,
    line,
    holds,
    waits,
    running,
    next,
    goingOn,
    dismissGoingOn: () => setGoingOn(null),
    setPaidUsage,
    refresh,
    holdOn,
    place: (card: Card) => line().findIndex((other) => other.card.id === card.id),
    /** Whether a card you start now has to wait its turn. */
    holdsBack: (card: Card) => !room() || !!holdOn(card),
    launching: (id: number) => launching().has(id),
    launch: (id: number, sessionId: string) => setLaunching((all) => new Map(all).set(id, sessionId)),
    launched(id: number) {
      asked++;
      batch(() => {
        setLine((all) => all.filter(({ card }) => card.id !== id));
        setLaunching((all) => new Map([...all].filter(([other]) => other !== id)));
      });
      void refresh().catch(() => {});
    },
    /** Leaves a card alone that couldn't even be marked as failed, so it isn't tried over and over. */
    skip: (id: number) => skipped.add(id),
    async add(card: Card, start?: QueuedStart, index?: number) {
      skipped.delete(card.id);
      await board.enqueue(card, start, index);
    },
  };
});
