import type { SessionPhase } from "../session";
import {
  endedNeed,
  holdOn,
  isWorkFailure,
  itemLabel,
  MINUTE,
  MOST_STRIKES,
  overBudget,
  promptFor,
  skips,
  workFailed,
  type Change,
  type Item,
  type Listed,
  type OpenPass,
  type Pass,
  type Skipped,
} from "./loops";

export interface Report {
  summary: string;
  changes: Omit<Change, "id" | "sessionId" | "at">[];
  notes?: string;
}

export interface LoopProgress {
  nextAt: number | null;
  note: string | null;
  strikes: number;
  sessionId: string | null;
}

export interface Waiting extends Item {
  skipped: Skipped | null;
}

export interface LoopHost {
  now(): number;
  /** The projects with a loop turned on. */
  projects(): Promise<string[]>;
  loops(folder: string): Promise<Listed[]>;
  check(folder: string, name: string): Promise<{ work: Item[]; checkAgainIn: number | null }>;
  passes(folder: string, name: string): Promise<Pass[]>;
  openPasses(): Promise<OpenPass[]>;
  startPass(folder: string, name: string, item: Item | null, title: string, sessionId: string): Promise<number>;
  finishPass(id: number, outcome: NonNullable<Pass["outcome"]>, summary: string, costUsd: number): Promise<void>;
  foundNothing(folder: string, name: string): Promise<void>;
  save(folder: string, name: string, progress: LoopProgress): Promise<void>;
  saveNotes(folder: string, name: string, notes: string): Promise<void>;
  addChanges(folder: string, name: string, sessionId: string, changes: Report["changes"]): Promise<void>;
  start(folder: string, loop: Listed, sessionId: string, title: string, prompt: string): Promise<void>;
  /** Goes on in a session that is there already. */
  tell(sessionId: string, prompt: string): Promise<void>;
  /** What such a session has cost so far, or null when it can't go on. */
  costIfUsable(sessionId: string): Promise<number | null>;
  phase(sessionId: string): SessionPhase | null;
  sleeping(sessionId: string): boolean;
  cost(sessionId: string): number;
  planUntil(): number | null;
  stuck(folder: string, loop: Listed, note: string): void;
  ranOut(folder: string, loop: Listed, need: string): void;
  /** Something about a loop is different now. */
  changed(folder: string): void;
  live: {
    open(passes: OpenPass[]): void;
    checking(key: string, on: boolean): void;
    waiting(key: string, items: Waiting[]): void;
  };
}

export const folderKey = (folder: string) => folder.replaceAll("/", "\\").replace(/\\+$/, "").toLowerCase();
export const loopKey = (folder: string, name: string) => `${folderKey(folder)}\n${name.trim().toLowerCase()}`;

const CUT_OFF = "Tenhand was closed while you were working. Look at where you stopped, and go on.";

/** Starts the work of loops when their time comes, and notes what came of it. */
export function createEngine(host: LoopHost) {
  let open: OpenPass[] = [];
  let loaded = false;
  let looking = false;
  const checking = new Set<string>();
  // Passes whose session is being started or told, so its last state isn't taken for the outcome.
  const starting = new Set<number>();
  const reports = new Map<string, Report>();
  const costBefore = new Map<number, number>();
  const saving = new Map<string, Promise<unknown>>();
  const toldRanOut = new Set<string>();

  const show = (passes: OpenPass[]) => host.live.open((open = passes));
  const openOf = (folder: string, name: string) =>
    open.filter((pass) => loopKey(pass.folder, pass.loop) === loopKey(folder, name));
  const find = async (folder: string, name: string) =>
    (await host.loops(folder)).find((loop) => loopKey(folder, loop.name) === loopKey(folder, name)) ?? null;

  /** One at a time for each loop, as a check and a session can end together. */
  function update(folder: string, name: string, change: (loop: Listed) => Partial<LoopProgress>): Promise<void> {
    const key = loopKey(folder, name);
    const next = (saving.get(key) ?? Promise.resolve()).then(async () => {
      const loop = await find(folder, name);
      if (!loop) return;
      const { nextAt, note, strikes, sessionId } = loop;
      await host.save(folder, loop.name, { nextAt, note, strikes, sessionId, ...change(loop) });
      host.changed(folder);
    });
    saving.set(
      key,
      next.catch(() => {}),
    );
    return next;
  }

  const strike = (folder: string, name: string, note: string, nextAt?: number) =>
    update(folder, name, (loop) => {
      const strikes = loop.strikes + 1;
      if (strikes === MOST_STRIKES) host.stuck(folder, loop, note);
      return { strikes, note, ...(nextAt !== undefined && { nextAt }) };
    });

  async function finish(pass: OpenPass, outcome: NonNullable<Pass["outcome"]>, detail = "") {
    show(open.filter(({ id }) => id !== pass.id));
    const id = pass.sessionId ?? "";
    const cost = Math.max(0, host.cost(id) - (costBefore.get(pass.id) ?? 0));
    const summary = reports.get(id)?.summary ?? detail;
    reports.delete(id);
    costBefore.delete(pass.id);
    await host.finishPass(pass.id, outcome, summary, cost);
    if (outcome === "failed") await strike(pass.folder, pass.loop, workFailed(detail || "It stopped with an error."));
    await update(pass.folder, pass.loop, (loop) => ({
      ...(outcome === "done" && isWorkFailure(loop.note) && { strikes: 0, note: null }),
      nextAt: host.now() + (loop.check ? 0 : loop.every * MINUTE),
    }));
  }

  /** After a restart: goes on with what was being worked on, unless the loop was turned off. */
  async function goOn(pass: OpenPass) {
    const loop = await find(pass.folder, pass.loop);
    const stopped = "Stopped when Tenhand closed";
    if (!pass.sessionId || !loop?.on || !loop.allowed) return finish(pass, "stopped", stopped);
    starting.add(pass.id);
    try {
      await host.tell(pass.sessionId, CUT_OFF);
    } catch {
      await finish(pass, "stopped", stopped);
    } finally {
      starting.delete(pass.id);
    }
  }

  async function settle() {
    for (const pass of open) {
      if (starting.has(pass.id)) continue;
      const phase = pass.sessionId ? host.phase(pass.sessionId) : null;
      if (!phase) {
        if (!pass.sessionId || !host.sleeping(pass.sessionId)) await goOn(pass);
      } else if (phase.kind === "done" || phase.kind === "stopped") await finish(pass, phase.kind);
      else if (phase.kind === "failed") await finish(pass, "failed", phase.detail);
    }
  }

  async function begin(folder: string, loop: Listed, item: Item | null) {
    const title = item ? itemLabel(item) : loop.name;
    const before = loop.session === "same" && loop.sessionId ? await host.costIfUsable(loop.sessionId) : null;
    const goesOn = before !== null;
    const sessionId = goesOn ? loop.sessionId! : crypto.randomUUID();
    const id = await host.startPass(folder, loop.name, item, title, sessionId);
    const work = { itemId: item?.id ?? null, summary: "", outcome: null, costUsd: 0, at: host.now(), endedAt: null };
    const pass: OpenPass = { ...work, id, kind: "work", title, sessionId, folder, loop: loop.name };
    starting.add(id);
    if (goesOn) costBefore.set(id, before);
    show([...open, pass]);
    if (loop.session === "same") await update(folder, loop.name, () => ({ sessionId }));
    const prompt = promptFor(loop, item);
    const started = goesOn ? host.tell(sessionId, prompt) : host.start(folder, loop, sessionId, title, prompt);
    // Making a worktree can take minutes, and other loops go on meanwhile.
    void started
      .then(
        () => void starting.delete(id),
        (error: unknown) => {
          starting.delete(id);
          return finish(pass, "failed", String(error).replace(/^Error: /, ""));
        },
      )
      .catch((error: unknown) => console.error("[loops]", error));
  }

  const room = (loop: Listed, folder: string) =>
    (loop.session === "same" ? 1 : loop.atOnce) - openOf(folder, loop.name).length;

  /** Looks for work and starts on it. `asked` means you pressed the button, so its hours don't matter. */
  async function pass(folder: string, name: string, asked: boolean) {
    const key = loopKey(folder, name);
    if (checking.has(key)) return;
    checking.add(key);
    host.live.checking(key, true);
    try {
      let loop = await find(folder, name);
      if (!loop) return;
      const now = host.now();
      if (!loop.check) {
        if (room(loop, folder) > 0) await begin(folder, loop, null);
        await update(folder, name, ({ every }) => ({ nextAt: host.now() + every * MINUTE }));
        return;
      }
      const { every } = loop;
      let found;
      try {
        found = await host.check(folder, name);
      } catch (error) {
        return await strike(folder, name, String(error).replace(/^Error: /, ""), now + every * MINUTE);
      }
      const again = found.checkAgainIn === null ? every * MINUTE : found.checkAgainIn * 1000;
      await update(folder, name, ({ note }) => ({
        nextAt: now + again,
        ...(!isWorkFailure(note) && { strikes: 0, note: null }),
      }));
      const passes = await host.passes(folder, name);
      const line: Waiting[] = found.work.map((item) => ({ ...item, skipped: skips(item.id, passes, now, every) }));
      const waits = () =>
        host.live.waiting(
          key,
          line.filter(({ skipped }) => skipped !== "working"),
        );
      waits();
      if (!line.length) await host.foundNothing(folder, name);
      while (line.some(({ skipped }) => !skipped)) {
        // It may have been paused, changed or used its budget since the check began.
        loop = await find(folder, name);
        if (!loop?.allowed || !loop.on || room(loop, folder) <= 0) break;
        if (asked ? overBudget(loop) : holdOn(loop, host.now(), host.planUntil())) break;
        const index = line.findIndex(({ skipped }) => !skipped);
        const [item] = line.splice(index, 1);
        waits();
        await begin(folder, loop, item);
      }
    } finally {
      checking.delete(key);
      host.live.checking(key, false);
      host.changed(folder);
    }
  }

  const due = (folder: string, loop: Listed) => {
    if (!loop.on || !loop.allowed || checking.has(loopKey(folder, loop.name)) || room(loop, folder) <= 0) return false;
    if ((loop.nextAt ?? 0) > host.now() || holdOn(loop, host.now(), host.planUntil())) return false;
    if (loop.session !== "same" || !loop.sessionId) return true;
    // You may be talking in its session yourself.
    const phase = host.phase(loop.sessionId);
    return !phase || phase.kind === "done" || phase.kind === "stopped" || phase.kind === "failed";
  };

  /** Tells once that something ran out, until it is renewed and runs out again. */
  const tellRanOut = (folder: string, loop: Listed) => {
    const need = loop.on && loop.allowed ? endedNeed(loop, host.now()) : null;
    const once = need && [loopKey(folder, loop.name), need.name, need.renewedAt].join("\n");
    if (!need || !once || toldRanOut.has(once)) return;
    toldRanOut.add(once);
    host.ranOut(folder, loop, need.name);
  };

  const failed = (error: unknown) => console.error("[loops]", error);

  async function look() {
    if (looking) return;
    looking = true;
    try {
      if (!loaded) {
        show(await host.openPasses());
        loaded = true;
      }
      await settle();
      for (const folder of await host.projects()) {
        const loops = await host.loops(folder).catch((error: unknown) => (failed(error), []));
        for (const loop of loops) {
          tellRanOut(folder, loop);
          if (due(folder, loop)) void pass(folder, loop.name, false).catch(failed);
        }
      }
    } finally {
      looking = false;
    }
  }

  return {
    look,
    /** Notes what Claude reports about the work of a loop. */
    async report(sessionId: string, report: Report) {
      const pass = open.find((one) => one.sessionId === sessionId);
      if (!pass) return;
      reports.set(sessionId, report);
      if (report.changes.length) await host.addChanges(pass.folder, pass.loop, sessionId, report.changes);
      if (report.notes !== undefined) await host.saveNotes(pass.folder, pass.loop, report.notes);
      host.changed(pass.folder);
    },
    async checkNow(folder: string, name: string) {
      const loop = await find(folder, name);
      if (!loop?.on || !loop.allowed) return;
      if (overBudget(loop)) throw new Error("It has used today's budget. Raise it to go on.");
      if (room(loop, folder) <= 0) throw new Error("It is still working. It looks again when it's done.");
      await update(folder, name, () => ({ strikes: 0, note: null }));
      await pass(folder, name, true);
    },
    inLoop: (sessionId: string) => open.some((pass) => pass.sessionId === sessionId),
  };
}
