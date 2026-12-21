import { createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { currentProject, projectFor, ProjectTile, SessionMenu, type MenuAction } from "../session";
import { board, type Card } from "./cards";
import { columns, inColumn, moveBlocked, positionAt, type Column, type ColumnId } from "./columns";
import { createCardDrag, type Drag } from "./drag";
import { DeleteIcon, EditIcon, MoreIcon, MoveIcon, PlusIcon } from "./icons";
import { TaskDialog } from "./TaskDialog";
import "./BoardPage.css";

type Editing = { card?: Card } | null;
type MenuAt = { card: Card; at: { x: number; y: number }; trigger?: HTMLElement; moving?: boolean } | null;

const UNDO_FOR = 8000;

export function BoardPage() {
  const project = () => projectFor(currentProject.folder());
  const [editing, setEditing] = createSignal<Editing>(null);
  const [menu, setMenu] = createSignal<MenuAt>(null);
  const [error, setError] = createSignal("");

  const remove = (card: Card) => board.remove(card).catch((reason) => setError(String(reason)));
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

  const move = (card: Card, to: ColumnId, index?: number) => {
    const column = inColumn(board.cards(), to).filter((other) => other.id !== card.id);
    const position = positionAt(column, index ?? column.length);
    if (card.status === to && card.position === position) return;
    board.move(card, to, position).catch((reason) => setError(String(reason)));
  };

  const cardDrag = createCardDrag((drag) => {
    if (drag.over && !moveBlocked(drag.card.status, drag.over)) move(drag.card, drag.over, drag.index);
  });

  const moveActions = (card: Card): MenuAction[] =>
    columns.map((column) => ({
      label: column.title,
      disabledReason: column.id === card.status ? "It's here now" : (moveBlocked(card.status, column.id) ?? undefined),
      run: () => move(card, column.id),
    }));

  const openMove = (card: Card, at: { x: number; y: number }, trigger?: HTMLElement) =>
    setMenu({ card, at, trigger, moving: true });

  const actions = (open: NonNullable<MenuAt>): MenuAction[] => [
    { label: "Edit", icon: <EditIcon />, shortcut: "E", run: () => setEditing({ card: open.card }) },
    {
      label: "Move to",
      icon: <MoveIcon />,
      shortcut: "M",
      run: () => openMove(open.card, open.at, open.trigger),
    },
    {
      label: "Delete",
      icon: <DeleteIcon />,
      shortcut: "Del",
      danger: true,
      run: () => void remove(open.card).then(offerUndo),
    },
  ];

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing() || menu() || cardDrag.drag() || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
    const focused = card && board.cards().find((c) => c.id === Number(card.dataset.card));
    if (e.key.toLowerCase() === "n" && board.project()) setEditing({});
    else if (focused && e.key.toLowerCase() === "e") setEditing({ card: focused });
    else if (focused && e.key.toLowerCase() === "m") {
      const box = card.getBoundingClientRect();
      openMove(focused, { x: box.left, y: box.bottom + 4 }, card);
    } else if (focused && e.key === "Delete") {
      (card.nextElementSibling ?? card.previousElementSibling)?.closest<HTMLElement>("[data-card]")?.focus();
      void remove(focused).then(offerUndo);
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
          <button type="button" class="board-button primary" onClick={() => setEditing({})} data-tip="New task · N">
            <PlusIcon />
            New task
          </button>
        </Show>
      </header>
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
                />
              )}
            </For>
          </div>
        </Match>
      </Switch>
      <Show when={board.deleted() || error() || board.error()}>
        <div class="board-status" role="status">
          <Show when={board.deleted()} fallback={<span class="board-error">{error() || board.error()}</span>}>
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
      <Show when={editing()}>{(shown) => <TaskDialog card={shown().card} onClose={() => setEditing(null)} />}</Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label={open().moving ? "Move to" : "Card actions"}
            at={open().at}
            trigger={open().trigger}
            actions={open().moving ? moveActions(open().card) : actions(open())}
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
}) {
  const headingId = `board-column-${props.column.id}`;
  const blocked = () => (props.drag ? moveBlocked(props.drag.card.status, props.column.id) : null);
  const target = () => !!props.drag && props.drag.over === props.column.id && !blocked();
  const shown = () => props.cards.filter((card) => !target() || card.id !== props.drag?.card.id);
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
        <h2 id={headingId}>{props.column.title}</h2>
        <span class="board-column-count">{props.cards.length}</span>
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
            <Show when={target()} fallback={<p class="board-column-empty">{props.column.empty}</p>}>
              {placeholder()}
            </Show>
          }
        >
          {(card, index) => (
            <>
              <Show when={slot(index())}>{placeholder()}</Show>
              <BoardCard
                card={card}
                onMenu={props.onMenu}
                lifted={props.drag?.card.id === card.id}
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

function BoardCard(props: {
  card: Card;
  onMenu(menu: MenuAt): void;
  lifted?: boolean;
  onGrab?(e: PointerEvent, card: Card): void;
}) {
  const project = () => projectFor(currentProject.folder());
  let more!: HTMLButtonElement;

  return (
    <article
      class="board-card"
      classList={{ lifted: props.lifted }}
      tabIndex={0}
      onPointerDown={(e) => props.onGrab?.(e, props.card)}
      data-card={props.card.id}
      aria-label={props.card.title}
      onContextMenu={(e) => {
        e.preventDefault();
        props.onMenu({ card: props.card, at: { x: e.clientX, y: e.clientY } });
      }}
    >
      <div class="board-card-top">
        <b class="board-card-title">{props.card.title}</b>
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
      <Show when={props.card.prompt}>
        <p class="board-card-prompt">{props.card.prompt}</p>
      </Show>
      <div class="board-card-meta">
        <ProjectTile project={project()} />
        <span>{project().name}</span>
      </div>
    </article>
  );
}
