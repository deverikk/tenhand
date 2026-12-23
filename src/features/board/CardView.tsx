import { createSignal, For, Match, Show, Switch } from "solid-js";
import { activePage } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { currentProject, formatCost, projectFor, SessionMenu, sessionPhaseOf } from "../session";
import { board, type Card } from "./cards";
import { now } from "./clock";
import { columnFor, formatRunTime, inColumn, moveActions, runTime, sendsBackOnDrop, type ColumnId } from "./columns";
import { BranchIcon, ChevronDownIcon, ChevronLeftIcon } from "./icons";
import { gate } from "./gate";
import { openCard } from "./openCard";
import { canOpenPull } from "./pull";
import { openPullFor } from "./PullDialog";
import { SendBackCard } from "./SendBackCard";
import { canSendBack } from "./sendBack";
import { PullChip } from "./PullChip";
import { stopCard } from "./startCard";
import "./CardView.css";

const STATUS: Record<ColumnId, string> = {
  backlog: "Backlog",
  running: "Running",
  "needs-you": "Needs you",
  review: "Review",
  done: "Done",
};

// Waiting work first, as the design orders it; Done stays folded to its count.
const LIST_ORDER: ColumnId[] = ["needs-you", "running", "review", "backlog"];

const backToBoard = () => activePage.set("board");

/** The open card's bar above its panes: what it is, where it stands, and what you can do with it. */
export function CardBar() {
  const [moving, setMoving] = createSignal<HTMLElement | null>(null);
  const [error, setError] = createSignal("");
  const [sendingBack, setSendingBack] = createSignal<HTMLElement | null>(null);
  let moveButton!: HTMLButtonElement;
  const phase = (card: Card) => (card.sessionId ? sessionPhaseOf(card.sessionId) : null);
  const working = (card: Card) => columnFor(phase(card)) === "running" || !!gate.get(card.id);

  return (
    <header class="card-bar">
      <button type="button" class="card-back" onClick={backToBoard}>
        <ChevronLeftIcon />
        Board
      </button>
      <Show when={board.opened()} fallback={<span class="muted">This task is no longer on the board.</span>}>
        {(card) => (
          <>
            <h1>{card().title}</h1>
            <span class="card-status">
              <Switch>
                <Match when={card().status === "running"}>
                  <Spinner />
                </Match>
                <Match when={card().status === "needs-you"}>
                  <span class="board-card-dot" />
                </Match>
              </Switch>
              {STATUS[card().status]}
            </span>
            <Show when={card().branch}>
              <span class="card-chip mono">
                <BranchIcon />
                {card().branch}
              </span>
            </Show>
            <PullChip card={card()} />
            <span class="card-chip" data-tip="Running time, paused while it waits on you">
              {formatRunTime(runTime(card(), now()))}
            </span>
            <span class="card-chip mono" data-tip="Cost so far">
              {formatCost(card().costUsd)}
            </span>
            <Show when={card().filesChanged !== null}>
              <span class="card-chip">
                {card().filesChanged} {card().filesChanged === 1 ? "file" : "files"}
              </span>
            </Show>
            <span class="board-gap" />
            <Show when={error()}>
              <span class="card-error" role="alert">
                {error()}
              </span>
            </Show>
            <Show when={working(card())}>
              <button
                type="button"
                class="board-button"
                onClick={() => void Promise.resolve(stopCard(card())).catch((reason) => setError(String(reason)))}
              >
                Stop
              </button>
            </Show>
            <Show when={canSendBack(card())}>
              <button
                type="button"
                class="board-button"
                aria-haspopup="dialog"
                onClick={(e) => setSendingBack(e.currentTarget)}
              >
                Send back…
              </button>
            </Show>
            <Show when={sendingBack()}>
              {(anchor) => <SendBackCard card={card()} anchor={anchor()} onClose={() => setSendingBack(null)} />}
            </Show>
            <Show when={card().status === "review" && canOpenPull(card())}>
              <button type="button" class="board-button primary" onClick={() => openPullFor(card())}>
                Open pull request
              </button>
            </Show>
            <button
              type="button"
              class="board-button"
              aria-haspopup="menu"
              ref={moveButton}
              onClick={() => setMoving(moveButton)}
            >
              Move to
              <ChevronDownIcon />
            </button>
            <Show when={moving()}>
              {(trigger) => {
                const box = trigger().getBoundingClientRect();
                return (
                  <SessionMenu
                    label="Move to"
                    at={{ x: box.left, y: box.bottom + 4 }}
                    trigger={trigger()}
                    actions={moveActions(card().status, (to) =>
                      sendsBackOnDrop(card().status, to)
                        ? setSendingBack(moveButton)
                        : void board.moveTo(card(), to).catch((reason) => setError(String(reason))),
                    )}
                    onClose={(refocus) => {
                      setMoving(null);
                      if (refocus) trigger().focus();
                    }}
                  />
                );
              }}
            </Show>
          </>
        )}
      </Show>
    </header>
  );
}

/** The board as a list beside an open card, to hop between cards without going back. */
export function CardList() {
  const project = () => projectFor(currentProject.folder());
  const done = () => inColumn(board.cards(), "done").length;

  const open = (card: Card) => {
    if (card.sessionId) void openCard(card);
    else backToBoard();
  };

  return (
    <nav class="card-list" aria-label="Board cards">
      <h2>{project().name} board</h2>
      <For each={LIST_ORDER}>
        {(column) => (
          <Show when={inColumn(board.cards(), column).length}>
            {(count) => (
              <section aria-label={STATUS[column]}>
                <h3>
                  <Show when={column === "needs-you"}>
                    <span class="board-card-dot" />
                  </Show>
                  {STATUS[column]}
                  <span class="muted">{count()}</span>
                </h3>
                <For each={inColumn(board.cards(), column)}>
                  {(card) => (
                    <button
                      type="button"
                      class="card-row"
                      classList={{ on: board.opened()?.id === card.id, waiting: column === "needs-you" }}
                      aria-current={board.opened()?.id === card.id ? "true" : undefined}
                      onClick={() => open(card)}
                    >
                      <span class="card-row-mark">
                        <Switch>
                          <Match when={column === "running"}>
                            <Spinner />
                          </Match>
                          <Match when={column === "needs-you"}>
                            <span class="board-card-dot" />
                          </Match>
                        </Switch>
                      </span>
                      <span class="card-row-title">{card.title}</span>
                      <Switch>
                        <Match when={column === "running"}>
                          <span class="card-row-meta">{formatRunTime(runTime(card, now()))}</span>
                        </Match>
                        <Match when={column === "review" && card.linesAdded !== null}>
                          <span class="card-row-meta mono added">+{card.linesAdded}</span>
                        </Match>
                      </Switch>
                    </button>
                  )}
                </For>
              </section>
            )}
          </Show>
        )}
      </For>
      <Show when={done()}>
        <h3>
          Done<span class="muted">{done()}</span>
        </h3>
      </Show>
    </nav>
  );
}
