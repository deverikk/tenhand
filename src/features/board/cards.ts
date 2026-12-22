import { invoke } from "@tauri-apps/api/core";
import { createEffect, createResource, createRoot, createSignal, on } from "solid-js";
import { currentProject, projectFor } from "../session";
import { inColumn, positionAt, type ColumnId } from "./columns";

export interface Card {
  id: number;
  title: string;
  prompt: string;
  status: ColumnId;
  position: number;
  createdAt: number;
  updatedAt: number;
  sessionId: string | null;
  branch: string | null;
  costUsd: number;
  runMs: number;
  runningSince: number | null;
  filesChanged: number | null;
  linesAdded: number | null;
  linesRemoved: number | null;
  planFirst: boolean;
  plan: string | null;
  worktree: string | null;
  checks: string | null;
  waitsFor: number | null;
  autoStart: boolean;
  base: string | null;
  pullRepo: string | null;
  pullNumber: number | null;
  issueNumber: number | null;
  startFailure: string | null;
  selfStartedAt: number | null;
}

export interface CardWorktree {
  sessionId: string;
  branch: string;
  path: string;
  base: string;
  byItself: boolean;
}

export interface Draft {
  title: string;
  prompt: string;
  planFirst: boolean;
  waitsFor: number | null;
  autoStart: boolean;
  issue?: number;
}

// The board follows the project the sidebar has open; it never mixes projects.
export const board = createRoot(() => {
  const project = () => projectFor(currentProject.folder()).path;
  const [cards, { mutate, refetch }] = createResource(
    () => project() || null,
    (path) => invoke<Card[]>("list_cards", { project: path }),
  );
  const [deleted, setDeleted] = createSignal<Card | null>(null);
  const [failure, setFailure] = createSignal("");
  const [saved, setSaved] = createSignal(0);
  const [openedId, setOpened] = createSignal<number | null>(null);
  createEffect(
    on(
      project,
      () => {
        setDeleted(null);
        setFailure("");
      },
      { defer: true },
    ),
  );

  const replace = (card: Card) => mutate((all) => all?.map((other) => (other.id === card.id ? card : other)));
  const replaceIfShown = (card: Card) => cards.latest?.some((other) => other.id === card.id) && replace(card);

  // Any project's card may have started or finished, so waiting cards are looked at again.
  const changed = () => setSaved((count) => count + 1);

  return {
    project,
    changes: saved,
    cards: () => cards.latest ?? [],
    loading: () => cards.loading && !cards.latest,
    error: () => (cards.error ? String(cards.error) : ""),
    deleted,
    failure,
    setFailure,
    opened: () => (cards.latest ?? []).find((card) => card.id === openedId()) ?? null,
    setOpened,
    async create(draft: Draft) {
      const card = await invoke<Card>("create_card", { project: project(), draft });
      mutate((all) => [...(all ?? []), card]);
      return card;
    },
    async update(id: number, draft: Draft) {
      replace(await invoke<Card>("update_card", { id, draft }));
      changed();
    },
    // index places it among the column's other cards; the bottom when left out.
    moveTo(card: Card, to: ColumnId, index?: number) {
      const column = inColumn(cards.latest ?? [], to).filter((other) => other.id !== card.id);
      const position = positionAt(column, index ?? column.length);
      if (card.status === to && card.position === position) return Promise.resolve();
      return this.move(card, to, position);
    },
    async move(card: Card, status: Card["status"], position: number) {
      replace({ ...card, status, position });
      try {
        replaceIfShown(await invoke<Card>("move_card", { id: card.id, status, position }));
        changed();
      } catch (reason) {
        void refetch();
        throw reason;
      }
    },
    // Shown in Running at once; saved as started only once its worktree exists.
    starting(card: Card) {
      replaceIfShown({ ...card, status: "running", position: Number.MAX_SAFE_INTEGER, startFailure: null });
    },
    async started(card: Card, worktree: CardWorktree) {
      replaceIfShown(await invoke<Card>("start_card", { id: card.id, worktree }));
    },
    async failStart(id: number, reason: string) {
      replaceIfShown(await invoke<Card>("fail_card_start", { id, reason }));
    },
    async seen(card: Card) {
      if (card.selfStartedAt !== null) replaceIfShown(await invoke<Card>("card_seen", { id: card.id }));
    },
    async recordCost(sessionId: string, costUsd: number) {
      const card = await invoke<Card | null>("card_cost", { sessionId, costUsd });
      if (card) replaceIfShown(card);
    },
    async refreshFiles(id: number) {
      const card = await invoke<Card>("refresh_card_files", { id });
      replaceIfShown(card);
      return card;
    },
    reload: () => void refetch(),
    async follow(sessionId: string, status: ColumnId) {
      const moved = await invoke<Card | null>("follow_session_card", { sessionId, status });
      if (moved) replaceIfShown(moved);
      return moved;
    },
    async savePull(id: number, repo: string, number: number) {
      replaceIfShown(await invoke<Card>("save_card_pull", { id, repo, number }));
    },
    async saveChecks(id: number, results: unknown[]) {
      replaceIfShown(await invoke<Card>("save_card_checks", { id, checks: JSON.stringify(results) }));
    },
    cardForSession: (sessionId: string) => invoke<Card | null>("card_for_session", { sessionId }),
    async keepPlan(sessionId: string, plan: string) {
      const card = await invoke<Card | null>("keep_card_plan", { sessionId, plan });
      if (card) replaceIfShown(card);
    },
    async remove(card: Card) {
      await invoke("delete_card", { id: card.id });
      mutate((all) => all?.filter((other) => other.id !== card.id));
      setDeleted(card);
    },
    async undoDelete() {
      const card = deleted();
      if (!card) return;
      setDeleted(null);
      await invoke("restore_card", { project: project(), card });
      void refetch();
    },
    forgetDeleted: () => setDeleted(null),
  };
});
