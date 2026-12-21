import { createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { currentProject, projectFor, ProjectTile, SessionMenu, type MenuAction } from "../session";
import { board, type Card } from "./cards";
import { columns, inColumn, type Column } from "./columns";
import { DeleteIcon, EditIcon, MoreIcon, PlusIcon } from "./icons";
import { TaskDialog } from "./TaskDialog";
import "./BoardPage.css";

type Editing = { card?: Card } | null;
type MenuAt = { card: Card; at: { x: number; y: number }; trigger?: HTMLElement } | null;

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

  const actions = (card: Card): MenuAction[] => [
    { label: "Edit", icon: <EditIcon />, shortcut: "E", run: () => setEditing({ card }) },
    {
      label: "Delete",
      icon: <DeleteIcon />,
      shortcut: "Del",
      danger: true,
      run: () => void remove(card).then(offerUndo),
    },
  ];

  const onKeyDown = (e: KeyboardEvent) => {
    if (editing() || menu() || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const card = (e.target as HTMLElement).closest<HTMLElement>("[data-card]");
    const focused = card && board.cards().find((c) => c.id === Number(card.dataset.card));
    if (e.key.toLowerCase() === "n" && board.project()) setEditing({});
    else if (focused && e.key.toLowerCase() === "e") setEditing({ card: focused });
    else if (focused && e.key === "Delete") {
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
      <Show when={editing()}>{(shown) => <TaskDialog card={shown().card} onClose={() => setEditing(null)} />}</Show>
      <Show when={menu()}>
        {(open) => (
          <SessionMenu
            label="Card actions"
            at={open().at}
            trigger={open().trigger}
            actions={actions(open().card)}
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

function BoardColumn(props: { column: Column; cards: Card[]; onAdd?: () => void; onMenu(menu: MenuAt): void }) {
  const headingId = `board-column-${props.column.id}`;

  return (
    <section class="board-column" data-column={props.column.id} aria-labelledby={headingId}>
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
        <For each={props.cards} fallback={<p class="board-column-empty">{props.column.empty}</p>}>
          {(card) => <BoardCard card={card} onMenu={props.onMenu} />}
        </For>
      </div>
    </section>
  );
}

function BoardCard(props: { card: Card; onMenu(menu: MenuAt): void }) {
  const project = () => projectFor(currentProject.folder());
  let more!: HTMLButtonElement;

  return (
    <article
      class="board-card"
      tabIndex={0}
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
