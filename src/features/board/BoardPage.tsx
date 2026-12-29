import { createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { addedItems, executeCommand } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { createGlide } from "../../ui/motion";
import {
  currentProject,
  projectFor,
  projectSettings,
  ProjectTile,
  SessionMenu,
  formatCost,
  loadSavedModels,
  sessionLimit,
  sessionModel,
  sessionPhaseOf,
  sessionReading,
  sessionSubagents,
  timeAgo,
  unusualModel,
  type MenuAction,
  type SessionPhase,
} from "../session";
import { retryStart, startCard, startQueued } from "./startCard";
import { canOpenPull } from "./pull";
import { openPullFor } from "./PullDialog";
import { PullChip } from "./PullChip";
import { board, type Card } from "./cards";
import {
  columns,
  formatRunTime,
  inColumn,
  inLine,
  moveActions,
  runTime,
  isFailure,
  moveBlocked,
  columnTitle,
  waitingOn,
  phaseLine,
  sendsBackOnDrop,
  startsOnDrop,
  type Column,
  type ColumnId,
} from "./columns";
import { createCardDrag, type Drag } from "./drag";
import {
  AgentsIcon,
  CheckIcon,
  ChevronDownIcon,
  LineIcon,
  LinkIcon,
  PullIcon,
  ClipIcon,
  TemplateIcon,
  ClockIcon,
  DeleteIcon,
  EditIcon,
  FileIcon,
  MoreIcon,
  MoveIcon,
  OpenIcon,
  PlanIcon,
  PlayIcon,
  PlusIcon,
  SendBackIcon,
  StartOverIcon,
  StoppedIcon,
} from "./icons";
import { now } from "./clock";
import { ordinal, waitText } from "./line";
import { queue } from "./queue";
import { AtOncePopover } from "./AtOncePopover";
import { QueueStrip } from "./QueueStrip";
import { openCard } from "./openCard";
import { planSteps } from "../session/plan";
import { approvePlan, editPlan, sendBackPlan } from "./plan";
import { SendBackPopover } from "./SendBackPopover";
import { SendBackCard } from "./SendBackCard";
import { canSendBack } from "./sendBack";
import { canStartOver, setStartingOver, startOverBlocked } from "./startOver";
import { noteBeingRead, roundOf } from "./notes";
import {
  checkTime,
  failedChecks,
  gateResult,
  problemLine,
  resultRow,
  savedChecks,
  timedOutChecks,
  type CheckResult,
  type CheckRun,
} from "./checks";
import { fixWithAgent, gate, stopChecks } from "./gate";
import { Spinner } from "../../ui/Spinner";
import { createTicking } from "../../ui/ticking";
import { StartPopover, type StartChoice } from "./StartPopover";
import { savedFiles, savedLinks } from "./cardFiles";
import { linkName } from "./links";
import { SaveTemplate } from "./SaveTemplate";
import { TaskDialog } from "./TaskDialog";
import "./BoardPage.css";

type Editing = { card?: Card } | null;
type MenuAt = { card: Card; at: { x: number; y: number }; trigger?: HTMLElement; moving?: boolean } | null;

const UNDO_FOR = 8000;
const REFRESH_EVERY = 20_000;

export function BoardPage() {
  const project = () => projectFor(currentProject.folder());
  const [editing, setEditing] = createSignal<Editing>(null);
  const [menu, setMenu] = createSignal<MenuAt>(null);
  const [error, setError] = createSignal("");
  const [starting, setStarting] = createSignal<{ card: Card; now: boolean } | null>(null);
  const [sendingBack, setSendingBack] = createSignal<Card | null>(null);
  const clock = window.setInterval(() => {
    for (const card of board.cards()) if (card.status === "running") void board.refreshFiles(card.id).catch(() => {});
  }, REFRESH_EVERY);
  onCleanup(() => clearInterval(clock));

  const remove = (card: Card) => board.remove(card).catch((reason) => setError(String(reason)));
  const deleteCard = async (card: Card) => {
    const sure =
      !card.sessionId ||
      (await askConfirm({
        title: `Delete “${card.title}”?`,
        body: `Its session and the worktree on ${card.branch ?? "its branch"} stay. Remove them from Worktrees when you're done.`,
        action: "Delete",
        danger: true,
      }));
    if (sure) await remove(card).then(offerUndo);
  };
  const undo = () => board.undoDelete().catch((reason) => setError(String(reason)));

  let undoTimer: number | undefined;
  const offerUndo = () => {
    clearTimeout(undoTimer);
    undoTimer = window.setTimeout(board.forgetDeleted, UNDO_FOR);
  };
  onCleanup(() => {
    clearTimeout(undoTimer);
    board.forgetDeleted();
  });

  const move = (card: Card, to: ColumnId, index?: number) =>
    void board.moveTo(card, to, index).catch((reason) => setError(String(reason)));

  const start = (card: Card, choice: StartChoice, now: boolean) =>
    startCard(card, choice, now).catch((reason: Error) => setError(reason.message));

  const waitReason = (card: Card) => {
    const other = waitingOn(card, board.cards());
    return other ? `Waiting for ${other.title} to be done` : undefined;
  };
  const report = (work: Promise<unknown>) => void work.catch((reason) => setError(String(reason)));
  const tryStart = (card: Card, now = false) => {
    const reason = waitReason(card);
    if (reason) setError(reason);
    else if (card.queuePosition === null) setStarting({ card, now });
    else if (now) report(startQueued({ card, project: board.project() ?? "" }));
  };
  const refocus = (card: Card) => root.querySelector<HTMLElement>(`[data-card="${card.id}"]`)?.focus();
  const moveInLine = async (card: Card, by: number) => {
    const line = inLine(board.cards());
    const index = line.findIndex((other) => other.id === card.id) + by;
    if (index < 0 || index >= line.length) return;
    await queue.add(card, undefined, index);
    refocus(card);
  };
  // Above the last card in line it joins or stays in the line; lower down it leaves it.
  const dropInBacklog = (card: Card, index: number) => {
    const line = inLine(board.cards()).filter((other) => other.id !== card.id);
    const was = inLine(board.cards()).findIndex((other) => other.id === card.id);
    const joins = was < 0 ? index < line.length : index <= line.length;
    if (!joins || card.sessionId) return move(card, "backlog", Math.max(0, index - line.length));
    const reason = waitReason(card);
    if (reason) setError(reason);
    else if (index !== was) report(queue.add(card, undefined, index));
  };
  const openSession = (card: Card) => void openCard(card);

  const [templating, setTemplating] = createSignal<Card>();

  const places = createMemo(() =>
    board
      .cards()
      .map((card) => `${card.id}:${card.status}:${card.queuePosition}:${card.position}`)
      .join(),
  );
  const glide = createGlide({
    host: () => root,
    item: "card",
    order: places,
    groupOf: (el) => el.closest<HTMLElement>("[data-column]")?.dataset.column,
  });

  const cardDrag = createCardDrag((drag) => {
    glide.dropped(String(drag.card.id), new DOMRect(drag.x - drag.grabX, drag.y - drag.grabY, drag.width, drag.height));
    if (drag.over && startsOnDrop(drag.card.status, drag.over)) tryStart(drag.card);
    else if (drag.over && sendsBackOnDrop(drag.card.status, drag.over)) setSendingBack(drag.card);
    else if (drag.over === "backlog") dropInBacklog(drag.card, drag.index);
    else if (drag.over && !moveBlocked(drag.card.status, drag.over)) move(drag.card, drag.over, drag.index);
  });

  const moveMenu = (card: Card) =>
    moveActions(card.status, (to) => {
      if (startsOnDrop(card.status, to)) tryStart(card);
      else if (sendsBackOnDrop(card.status, to)) setSendingBack(card);
      else move(card, to);
    });

  const openMove = (card: Card, at: { x: number; y: number }, trigger?: HTMLElement) =>
    setMenu({ card, at, trigger, moving: true });

  const actions = (open: NonNullable<MenuAt>): MenuAction[] => [
    open.card.sessionId
      ? { label: "Open", icon: <OpenIcon />, shortcut: "Enter", run: () => openSession(open.card) }
      : {
          label: "Start",
          icon: <PlayIcon />,
          shortcut: "S",
          disabledReason:
            open.card.status !== "backlog"
              ? "Only Backlog tasks start"
              : open.card.queuePosition !== null
                ? "It's in line"
                : waitReason(open.card),
          run: () => tryStart(open.card),
        },
    ...(open.card.status === "backlog" && !open.card.sessionId && !waitReason(open.card)
      ? [
          ...(open.card.queuePosition !== null || queue.holdsBack(open.card)
            ? [{ label: "Start now", icon: <PlayIcon />, shortcut: "Shift+S", run: () => tryStart(open.card, true) }]
            : []),
          ...(open.card.queuePosition !== null
            ? [{ label: "Take out of line", icon: <LineIcon />, run: () => report(board.unqueue(open.card)) }]
            : []),
        ]
      : []),
    ...(canSendBack(open.card)
      ? [{ label: "Send back…", icon: <SendBackIcon />, shortcut: "B", run: () => setSendingBack(open.card) }]
      : []),
    ...(canStartOver(open.card)
      ? [
          {
            label: "Start over…",
            icon: <StartOverIcon />,
            disabledReason: startOverBlocked(open.card) ?? undefined,
            run: () => setStartingOver(open.card),
          },
        ]
      : []),
    ...(open.card.sessionId
      ? []
      : [{ label: "Waits for…", icon: <LinkIcon />, run: () => setEditing({ card: open.card }) }]),
    ...(canOpenPull(open.card)
      ? [
          {
            label: "Open pull request",
            icon: <PullIcon />,
            run: () => openPullFor(open.card),
          },
        ]
      : []),
    ...(open.card.sessionId && sessionPhaseOf(open.card.sessionId)?.kind === "plan"
      ? [{ label: "Edit plan", icon: <PlanIcon />, run: () => void editPlan(open.card) }]
      : []),
    { label: "Edit", icon: <EditIcon />, shortcut: "E", run: () => setEditing({ card: open.card }) },
    { label: "Save as a template…", icon: <TemplateIcon />, run: () => setTemplating(open.card) },
    {
      label: "Move to",
      icon: <MoveIcon />,
      shortcut: "M",
      run: () => openMove(open.card, open.at, open.trigger),
    },
    ...addedItems("card", { taskId: open.card.id, sessionId: open.card.sessionId }),
    {
      label: "Delete",
      icon: <DeleteIcon />,
      shortcut: "Del",
      danger: true,
      run: () => void deleteCard(open.card),
    },
  ];

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing() || templating() || menu() || starting() || sendingBack() || cardDrag.drag() || e.ctrlKey || e.metaKey)
      return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
    const focused = card && board.cards().find((c) => c.id === Number(card.dataset.card));
    if (e.altKey) {
      const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!by || !focused || focused.queuePosition === null) return;
      report(moveInLine(focused, by));
    } else if (e.key.toLowerCase() === "n" && board.project()) setEditing({});
    else if (focused && e.key.toLowerCase() === "e") setEditing({ card: focused });
    else if (focused && e.key.toLowerCase() === "s" && focused.status === "backlog" && !focused.sessionId)
      tryStart(focused, e.shiftKey);
    else if (focused && e.key.toLowerCase() === "b" && canSendBack(focused)) setSendingBack(focused);
    else if (focused && e.key === "Enter" && focused.sessionId) openSession(focused);
    else if (focused && e.key.toLowerCase() === "m") {
      const box = card.getBoundingClientRect();
      openMove(focused, { x: box.left, y: box.bottom + 4 }, card);
    } else if (focused && e.key === "Delete") {
      void deleteCard(focused);
    } else return;
    e.preventDefault();
  };

  let root!: HTMLElement;
  onMount(() => root.addEventListener("keydown", onKeyDown));

  return (
    <section class="board" aria-label="Board" ref={root}>
      <header class="board-head">
        <h1>Board</h1>
        <Show when={project().path}>
          <span class="board-project">
            <ProjectTile project={project()} />
            {project().name}
          </span>
          <span class="board-gap" />
          <button
            type="button"
            class="board-button ghost"
            data-tip="The commands a task must pass before it reaches Review"
            onClick={() => void executeCommand("board.editChecks").catch((reason) => setError(String(reason)))}
          >
            Checks
          </button>
          <button type="button" class="board-button primary" onClick={() => setEditing({})} data-tip="New task · N">
            <PlusIcon />
            New task
          </button>
        </Show>
      </header>
      <QueueStrip />
      <Switch>
        <Match when={!project().path}>
          <EmptyState
            class="board-empty"
            icon={<FolderOpenIcon />}
            title="Open a project to see its board"
            body="Each project has its own board. Pick one from the project switcher in the sidebar."
          />
        </Match>
        <Match when={true}>
          <div class="board-columns">
            <For each={columns}>
              {(column) => (
                <BoardColumn
                  column={column}
                  cards={inColumn(board.cards(), column.id)}
                  onAdd={column.id === "backlog" ? () => setEditing({}) : undefined}
                  onMenu={setMenu}
                  drag={cardDrag.drag()}
                  onGrab={cardDrag.start}
                  crossing={glide.crossing()}
                />
              )}
            </For>
          </div>
        </Match>
      </Switch>
      <Show when={board.deleted() || error() || board.failure() || board.error()}>
        <div class="board-status" role="status">
          <Show
            when={board.deleted()}
            fallback={<span class="board-error">{error() || board.failure() || board.error()}</span>}
          >
            {(card) => (
              <>
                <span>Deleted “{card().title}”</span>
                <button type="button" class="board-button" onClick={() => void undo()}>
                  Undo
                </button>
              </>
            )}
          </Show>
        </div>
      </Show>
      <Show when={cardDrag.drag()}>
        {(shown) => (
          <Portal>
            <div
              class="board-lifted"
              style={{
                width: `${shown().width}px`,
                translate: `${shown().x - shown().grabX}px ${shown().y - shown().grabY}px`,
              }}
            >
              <BoardCard card={shown().card} onMenu={() => {}} />
            </div>
          </Portal>
        )}
      </Show>
      <Show when={starting()}>
        {(shown) => (
          <Show when={board.project()}>
            {(repo) => {
              const { card: chosen, now } = shown();
              return (
                <StartPopover
                  card={chosen}
                  project={repo()}
                  anchor={root.querySelector<HTMLElement>(`[data-card="${chosen.id}"]`) ?? root}
                  inLine={!now && queue.holdsBack(chosen)}
                  onStart={(choice) => void start(chosen, choice, now)}
                  onClose={() => setStarting(null)}
                />
              );
            }}
          </Show>
        )}
      </Show>
      <Show when={sendingBack()} keyed>
        {(card) => (
          <SendBackCard
            card={card}
            anchor={root.querySelector<HTMLElement>(`[data-card="${card.id}"]`) ?? root}
            onClose={() => setSendingBack(null)}
          />
        )}
      </Show>
      <Show when={templating()}>
        {(card) => (
          <SaveTemplate
            content={card()}
            leavesOut={!!savedFiles(card()).length || !!savedLinks(card()).length}
            onClose={() => setTemplating()}
          />
        )}
      </Show>
      <Show when={editing()}>{(shown) => <TaskDialog card={shown().card} onClose={() => setEditing(null)} />}</Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label={open().moving ? "Move to" : "Card actions"}
            at={open().at}
            trigger={open().trigger}
            actions={open().moving ? moveMenu(open().card) : actions(open())}
            onClose={(refocus) => {
              const trigger = open().trigger;
              setMenu(null);
              if (refocus) trigger?.focus();
            }}
          />
        )}
      </Show>
    </section>
  );
}

function BoardColumn(props: {
  column: Column;
  cards: Card[];
  onAdd?: () => void;
  onMenu(menu: MenuAt): void;
  drag: Drag | null;
  onGrab(e: PointerEvent, card: Card): void;
  crossing: ReadonlySet<string>;
}) {
  const headingId = `board-column-${props.column.id}`;
  const blocked = () => (props.drag ? moveBlocked(props.drag.card.status, props.column.id) : null);
  const target = () => !!props.drag && props.drag.over === props.column.id && !blocked();
  const shown = () => props.cards.filter((card) => !target() || card.id !== props.drag?.card.id);
  const queued = () => (props.column.id === "backlog" ? inLine(shown()).length : 0);
  // At the end of the line, a card in it stays in it, and any other goes below.
  const slotAbove = () => props.drag?.card.queuePosition !== null;
  const isRunning = () => props.column.id === "running";
  const atOnce = () => queue.settings.value().atOnce;
  const working = () => isRunning() && props.cards.some((card) => !card.sessionId || !sessionLimit(card.sessionId));
  const [choosing, setChoosing] = createSignal(false);
  let count!: HTMLButtonElement;
  const slot = (index: number) => target() && props.drag?.index === index;
  const placeholder = () => (
    <div class="board-drop" style={{ height: `${props.drag?.height ?? 64}px` }}>
      <Show when={props.column.id === "done"}>Drop to mark done · or press M</Show>
    </div>
  );

  return (
    <section
      class="board-column"
      classList={{ target: target(), blocked: !!blocked() }}
      data-column={props.column.id}
      aria-labelledby={headingId}
    >
      <header class="board-column-head">
        <Show when={working()}>
          <Spinner />
        </Show>
        <h2 id={headingId}>{props.column.title}</h2>
        <Show when={isRunning()} fallback={<span class="board-column-count">{props.cards.length}</span>}>
          <span class="board-column-count">
            {atOnce() === null ? queue.running() : `${queue.running()} of ${atOnce()}`}
          </span>
          <button
            type="button"
            class="board-icon-button"
            aria-label="How many run at once"
            aria-haspopup="dialog"
            aria-expanded={choosing()}
            data-tip="How many run at once"
            ref={count}
            onClick={() => setChoosing(!choosing())}
          >
            <ChevronDownIcon />
          </button>
          <Show when={choosing()}>
            <AtOncePopover anchor={count} onClose={() => setChoosing(false)} />
          </Show>
        </Show>
        <Show when={props.onAdd}>
          {(add) => (
            <button
              type="button"
              class="board-icon-button"
              aria-label={`Add to ${props.column.title}`}
              data-tip={`Add to ${props.column.title}`}
              onClick={add()}
            >
              <PlusIcon />
            </button>
          )}
        </Show>
      </header>
      <div class="board-column-cards">
        <For
          each={shown()}
          fallback={
            <Show
              when={target()}
              fallback={
                <p class="board-column-empty">
                  {isRunning() && queue.line().length ? "Free for the next card" : props.column.empty}
                </p>
              }
            >
              {placeholder()}
            </Show>
          }
        >
          {(card, index) => (
            <>
              <Show when={slot(index()) && (index() !== queued() || slotAbove())}>{placeholder()}</Show>
              <Show when={queued() > 0 && index() === 0}>
                <h3 class="board-line-head">Next up</h3>
              </Show>
              <Show when={queued() > 0 && index() === queued()}>
                <h3 class="board-line-head">Not started</h3>
              </Show>
              <Show when={slot(index()) && index() === queued() && !slotAbove()}>{placeholder()}</Show>
              <BoardCard
                card={card}
                onMenu={props.onMenu}
                lifted={props.drag?.card.id === card.id}
                crossing={props.crossing.has(String(card.id))}
                onGrab={props.onGrab}
              />
            </>
          )}
        </For>
        <Show when={shown().length > 0 && slot(shown().length)}>{placeholder()}</Show>
      </div>
    </section>
  );
}

function CheckRows(props: { runs: CheckRun[]; onStop?(): void }) {
  const now = createTicking();
  return (
    <ul class="board-checks">
      <For each={props.runs}>
        {(run) => (
          <li classList={{ muted: run.status === "waiting" || run.status === "notRun" }}>
            <Switch fallback={<span class="board-check-ring" />}>
              <Match when={run.status === "passed"}>
                <CheckIcon class="passed" />
              </Match>
              <Match when={run.status === "failed" || run.status === "timedOut"}>
                <span class="board-card-failed" />
              </Match>
              <Match when={run.status === "stopped"}>
                <StoppedIcon />
              </Match>
              <Match when={run.status === "running"}>
                <Spinner />
              </Match>
            </Switch>
            <span class="board-check-name">{run.name}</span>
            <span class="board-check-time">{checkTime(run, now())}</span>
            <Show when={run.status === "running" && props.onStop}>
              {(stop) => (
                <button
                  type="button"
                  class="board-button"
                  aria-label={`Stop ${run.name}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => stop()()}
                >
                  Stop
                </button>
              )}
            </Show>
          </li>
        )}
      </For>
    </ul>
  );
}

function CardActions(props: { children: (run: (action: () => unknown) => void) => JSX.Element }) {
  const [error, setError] = createSignal("");
  const run = (action: () => unknown) =>
    void Promise.resolve()
      .then(action)
      .catch((reason) => setError(String(reason)));
  return (
    <>
      <div class="board-plan-actions" onPointerDown={(e) => e.stopPropagation()}>
        {props.children(run)}
      </div>
      <Show when={error()}>
        <span class="board-plan-error" role="alert">
          {error()}
        </span>
      </Show>
    </>
  );
}

const SHOWN_LINES = 2;

/** The end of what a check printed before it ran out of time; a click shows all that was kept. */
function LastOutput(props: { lines: string[] }) {
  const [all, setAll] = createSignal(false);
  return (
    <button
      type="button"
      class="board-output"
      classList={{ all: all() }}
      aria-expanded={all()}
      data-tip={all() ? undefined : "Show the last output"}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => setAll(!all())}
    >
      {props.lines.slice(all() ? 0 : -SHOWN_LINES).join("\n")}
    </button>
  );
}

function GateProblem(props: { card: Card; results: CheckResult[] }) {
  const stopped = () => gateResult(props.results) === "stopped";
  const failed = () => failedChecks(props.results).length > 0;
  const late = () => timedOutChecks(props.results);
  const again = () => executeCommand("board.runChecks", { sessionId: props.card.sessionId });
  return (
    <>
      <Show when={stopped()}>
        <CheckRows runs={props.results.map(resultRow)} />
      </Show>
      <For each={stopped() ? [] : late().filter((check) => check.output.length)}>
        {(check) => <LastOutput lines={check.output} />}
      </For>
      <CardActions>
        {(run) => (
          <>
            <Show when={stopped() || late().length}>
              <button
                type="button"
                class="board-button"
                classList={{ primary: stopped() || !failed() }}
                onClick={() => run(again)}
              >
                {stopped() ? "Run checks again" : "Run again"}
              </button>
            </Show>
            <Show when={!stopped()}>
              <button
                type="button"
                class="board-button"
                classList={{ primary: failed() }}
                onClick={() => run(() => fixWithAgent(props.card))}
              >
                Fix with agent
              </button>
            </Show>
            <button type="button" class="board-button" onClick={() => run(() => board.moveTo(props.card, "review"))}>
              Review anyway
            </button>
          </>
        )}
      </CardActions>
    </>
  );
}

function StartAgain(props: { card: Card }) {
  return (
    <CardActions>
      {(run) => (
        <>
          <button
            type="button"
            class="board-button primary"
            onClick={() => run(() => retryStart(props.card, board.project() ?? ""))}
          >
            Try again
          </button>
          <button type="button" class="board-button" onClick={() => run(() => board.moveTo(props.card, "backlog"))}>
            Move to Backlog
          </button>
        </>
      )}
    </CardActions>
  );
}

type PlanPhase = Extract<SessionPhase, { kind: "plan" }>;

const SHOWN_STEPS = 5;

function PlanSteps(props: { card: Card; asking: PlanPhase }) {
  const steps = () => planSteps(props.asking.plan);
  const [sendingBack, setSendingBack] = createSignal(false);
  let sendBack!: HTMLButtonElement;
  const [error, setError] = createSignal("");
  const stop = (e: Event) => e.stopPropagation();
  const approve = () => approvePlan(props.card, props.asking).catch((reason) => setError(String(reason)));

  return (
    <>
      <Show when={steps().length}>
        <ol class="board-plan-steps">
          <For each={steps().slice(0, SHOWN_STEPS)}>{(step) => <li>{step}</li>}</For>
        </ol>
        <Show when={steps().length > SHOWN_STEPS}>
          <span class="board-plan-more">and {steps().length - SHOWN_STEPS} more</span>
        </Show>
      </Show>
      <div class="board-plan-actions" onPointerDown={stop}>
        <button type="button" class="board-button primary" onClick={() => void approve()}>
          Approve plan
        </button>
        <button
          type="button"
          class="board-button"
          ref={sendBack}
          aria-haspopup="dialog"
          onClick={() => setSendingBack(true)}
        >
          Send back…
        </button>
        <Show when={sendingBack()}>
          <SendBackPopover
            anchor={sendBack}
            label="What should change in the plan?"
            onSend={(text) => sendBackPlan(props.card, props.asking, text)}
            onClose={() => setSendingBack(false)}
          />
        </Show>
      </div>
      <Show when={error()}>
        <span class="board-plan-error" role="alert">
          {error()}
        </span>
      </Show>
    </>
  );
}

function BoardCard(props: {
  card: Card;
  onMenu(menu: MenuAt): void;
  lifted?: boolean;
  crossing?: boolean;
  onGrab?(e: PointerEvent, card: Card): void;
}) {
  const project = () => projectFor(currentProject.folder());
  const phase = () => (props.card.sessionId ? sessionPhaseOf(props.card.sessionId) : null);
  const subagents = () => (props.card.sessionId ? sessionSubagents(props.card.sessionId) : 0);
  const checking = () => gate.get(props.card.id);
  const problem = () => {
    if (props.card.status !== "needs-you" || phase()?.kind !== "done") return null;
    const results = savedChecks(props.card);
    return ["failed", "stopped"].includes(gateResult(results)) ? results : null;
  };
  const passedChecks = () => gateResult(savedChecks(props.card)) === "passed";
  const couldntStart = () => props.card.status === "needs-you" && !props.card.sessionId && props.card.startFailure;
  const mark = () => {
    if (props.card.status !== "needs-you") return null;
    const now = phase();
    const results = problem();
    if (couldntStart() || (now && isFailure(now)) || (results && gateResult(results) === "failed"))
      return "board-card-failed";
    return now && "board-card-dot";
  };
  const reading = () =>
    props.card.status === "running" && props.card.sessionId
      ? noteBeingRead(props.card, sessionReading(props.card.sessionId))
      : null;
  const statusLine = (now: SessionPhase) => {
    if (checking()) return "Checking before review";
    if (reading()) return "Reading your note";
    return problemLine(problem() ?? []) || phaseLine(now);
  };
  const reviewing = () => props.card.status === "review" || props.card.status === "done";
  const waiting = () => (props.card.sessionId ? null : waitingOn(props.card, board.cards()));
  const place = () => (props.card.queuePosition === null ? -1 : queue.place(props.card));
  const waitsBecause = () => waitText(place(), queue.holdOn(props.card), queue.settings.value().starting, queue.now());
  const atLimit = () => !!props.card.sessionId && !!sessionLimit(props.card.sessionId);
  const figures = () => `${formatRunTime(runTime(props.card, now()))} · ${formatCost(props.card.costUsd)}`;
  const model = createMemo(() =>
    unusualModel(
      loadSavedModels(),
      props.card.model ?? projectSettings.of(board.project()).model,
      props.card.sessionId && sessionModel(props.card.sessionId),
    ),
  );
  const along = createMemo(() => [
    ...savedFiles(props.card).map(({ name }) => name),
    ...savedLinks(props.card).map(linkName),
  ]);
  let more!: HTMLButtonElement;

  return (
    <article
      class="board-card"
      classList={{ lifted: props.lifted, crossing: props.crossing, waiting: props.card.status === "needs-you" }}
      tabIndex={0}
      onPointerDown={(e) => props.onGrab?.(e, props.card)}
      data-card={props.card.id}
      aria-label={
        place() < 0
          ? props.card.title
          : `${props.card.title}, ${ordinal(place() + 1)} in line, ${waitsBecause().toLowerCase()}`
      }
      onContextMenu={(e) => {
        e.preventDefault();
        props.onMenu({ card: props.card, at: { x: e.clientX, y: e.clientY } });
      }}
    >
      <div class="board-card-top">
        <Show when={mark()}>{(kind) => <span class={kind()} aria-hidden="true" />}</Show>
        <b class="board-card-title">{props.card.title}</b>
        <Show when={place() >= 0}>
          <span class="board-card-place">{ordinal(place() + 1)}</span>
        </Show>
        <Show when={props.card.sessionId && reviewing()}>
          <span class="board-card-figures mono">{figures()}</span>
        </Show>
        <button
          type="button"
          class="board-icon-button board-card-more"
          aria-label="Card actions"
          aria-haspopup="menu"
          ref={more}
          onClick={() => {
            const box = more.getBoundingClientRect();
            props.onMenu({ card: props.card, at: { x: box.left, y: box.bottom + 4 }, trigger: more });
          }}
        >
          <MoreIcon />
        </button>
      </div>
      <Show
        when={props.card.status !== "done" && phase()}
        fallback={
          <>
            <Show when={couldntStart()}>
              {(reason) => (
                <>
                  <span class="board-card-status wrap">Couldn't start · {reason()}</span>
                  <StartAgain card={props.card} />
                </>
              )}
            </Show>
            <Show when={place() >= 0}>
              <div class="board-card-wait">
                <ClockIcon />
                {waitsBecause()}
              </div>
            </Show>
            <Show when={!couldntStart() && place() < 0 && props.card.prompt}>
              <p class="board-card-prompt">{props.card.prompt}</p>
            </Show>
            <Show when={waiting()}>
              {(other) => (
                <div class="board-card-wait">
                  <LinkIcon />
                  <span class="board-card-wait-name">
                    Waits for <b>{other().title}</b>
                  </span>
                  <Show when={other().status === "running"}>
                    <Spinner />
                  </Show>
                  <span class="board-card-wait-state">{columnTitle(other().status)}</span>
                </div>
              )}
            </Show>
          </>
        }
      >
        {(now) => (
          <>
            <span class="board-card-status" classList={{ wrap: !!problem() || now().kind === "setup-failed" }}>
              {statusLine(now())}
            </span>
            <Show when={reading()}>{(note) => <p class="board-card-note">{note()}</p>}</Show>
            <Show when={checking()}>
              {(runs) => <CheckRows runs={runs()} onStop={() => void stopChecks(props.card.id)} />}
            </Show>
            <Show when={problem()}>{(results) => <GateProblem card={props.card} results={results()} />}</Show>
            <Show when={props.card.status === "needs-you" && now().kind === "setup-failed"}>
              <StartAgain card={props.card} />
            </Show>
            <Show when={now().kind === "question"}>
              <div class="board-plan-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button type="button" class="board-button primary" onClick={() => void openCard(props.card)}>
                  Open
                </button>
              </div>
            </Show>
            <Show when={now().kind === "plan" && now()}>
              {(asking) => <PlanSteps card={props.card} asking={asking() as PlanPhase} />}
            </Show>
            <Show when={!atLimit() && (now().kind === "starting" || now().kind === "running")}>
              <span class="board-card-progress" aria-hidden="true">
                <span />
              </span>
            </Show>
          </>
        )}
      </Show>
      <Show when={props.card.status !== "done" && props.card.selfStartedAt}>
        {(at) => (
          <div class="board-card-wait">
            <LinkIcon />
            Started by itself {timeAgo(at(), now()).toLowerCase()}
          </div>
        )}
      </Show>
      <div class="board-card-meta">
        <ProjectTile project={project()} />
        <span>{project().name}</span>
        <Show when={model()}>{(name) => <span class="board-card-model">{name()}</span>}</Show>
        <PullChip card={props.card} />
        <Show when={!props.card.sessionId && along().length}>
          <span class="board-card-figure" data-tip={along().join("\n")}>
            <ClipIcon />
            {along().length}
          </span>
        </Show>
        <Show when={waiting()}>
          <span class="board-gap" />
          <span>{props.card.autoStart ? "Starts when it's done" : "Start by hand"}</span>
        </Show>
        <Show when={couldntStart() && props.card.autoStart}>
          <span class="board-gap" />
          <span>Was starting by itself</span>
        </Show>
        <Show when={props.card.sessionId}>
          <span class="board-gap" />
          <Show when={props.card.status !== "done" && roundOf(props.card) > 1}>
            <span class="board-card-place">Round {roundOf(props.card)}</span>
          </Show>
          <Show
            when={!reviewing()}
            fallback={
              <>
                <Show when={passedChecks()}>
                  <span class="board-card-figure board-checks-passed">
                    <CheckIcon />
                    Checks passed
                  </span>
                </Show>
                <Show when={props.card.linesAdded !== null}>
                  <span class="board-card-lines mono">
                    <span class="added">+{props.card.linesAdded}</span>
                    <span class="removed">−{props.card.linesRemoved}</span>
                  </span>
                </Show>
              </>
            }
          >
            <span class="board-card-figure" data-tip="Running time, paused while it waits on you">
              <ClockIcon />
              {formatRunTime(runTime(props.card, now()))}
            </span>
            <span class="board-card-figure mono" data-tip="Cost so far">
              {formatCost(props.card.costUsd)}
            </span>
            <Show when={props.card.filesChanged !== null}>
              <span class="board-card-figure" data-tip="Files changed">
                <FileIcon />
                {props.card.filesChanged}
              </span>
            </Show>
            <Show when={subagents() > 0}>
              <span class="board-card-figure" data-tip="Subagents working">
                <AgentsIcon />
                {subagents()}
              </span>
            </Show>
          </Show>
        </Show>
      </div>
    </article>
  );
}
