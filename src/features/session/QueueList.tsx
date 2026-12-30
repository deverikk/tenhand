import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch, type JSX } from "solid-js";
import { ClockIcon } from "../../ui/ClockIcon";
import { DenyIcon } from "../../ui/commandIcons";
import { AttachmentCount, SentAttachments } from "./AttachmentTiles";
import { labelOf } from "./attachments";
import { isLinked, shownPrompt } from "./linkedText";
import { queues } from "./messageQueue";
import type { Attachment } from "./protocol";
import { ENDED_BY, groupOf, inGroup, removeLabel, sendLabel, unsentLabel, waitingLabel } from "./queue";
import type { Group, QueuedMessage } from "./queue";
import { createRowDrag } from "./queueDrag";
import { SessionMenu, type MenuAction } from "./SessionMenu";
import "./QueueList.css";

const SHOWN = 3;
const NOTE_MS = 10_000;

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);
const UP = "M8 13V3M3.5 7.5 8 3l4.5 4.5";
const DOWN = "M8 3v10M3.5 8.5 8 13l4.5-4.5";
const PENCIL = "M3 13l.6-2.6L10.8 3.2a1.2 1.2 0 0 1 1.7 0l.3.3a1.2 1.2 0 0 1 0 1.7L5.6 12.4z";
const CROSS = "M4.5 4.5l7 7m0-7l-7 7";
const GRIP = "M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01";
const DOTS = "M3.5 8h.01M8 8h.01M12.5 8h.01";
export const StopSquare = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="3.5" y="3.5" width="9" height="9" rx="2" fill="currentColor" stroke="none" />
  </svg>
);

interface Note {
  text: string;
  undo?: { message: QueuedMessage; index: number };
}

function Editor(props: {
  message: QueuedMessage;
  onSave(text: string, attachments: Attachment[]): void;
  onCancel(): void;
  read: boolean;
}) {
  const [text, setText] = createSignal(props.message.text);
  const [attachments, setAttachments] = createSignal([...props.message.attachments]);
  const filled = () => !!text().trim() || attachments().length > 0;
  let field!: HTMLTextAreaElement;
  const save = () => filled() && props.onSave(text().trim(), attachments());
  queueMicrotask(() => {
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
  return (
    <div class="queue-editor">
      <Show when={attachments().length}>
        <SentAttachments
          attachments={attachments()}
          onRemove={(removed) => setAttachments((all) => all.filter((one) => one !== removed))}
        />
      </Show>
      <textarea
        ref={field}
        rows={1}
        aria-label="Waiting message"
        value={text()}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "Escape") props.onCancel();
          else if (e.key === "Enter" && !e.shiftKey) save();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      <div class="queue-editor-bar">
        <span class="queue-hint" role={props.read ? "alert" : undefined}>
          {props.read ? "Claude has already read this" : "Held while you edit"}
        </span>
        <button type="button" class="queue-button quiet" onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="button" class="queue-button primary" disabled={!filled()} onClick={save}>
          {props.read ? "Send as a new message" : "Save"}
        </button>
      </div>
    </div>
  );
}

/** The messages waiting for Claude, between the chat and the message box. */
export function QueueList(props: {
  sessionId: string;
  running: boolean;
  /** A permission prompt or question is open above the list. */
  asking: boolean;
  /** Waiting for a plan limit to reset. */
  paused: boolean;
  /** Held up by the session's spending limit. */
  atLimit: boolean;
  /** Whether what Claude is doing can be stopped right now. */
  canStop: boolean;
  onSendNow(id: string): void;
  onSendUnsent(): void;
  onSendNew(text: string, attachments: Attachment[]): void;
  onLeave(): void;
  ref?(focusLast: () => boolean): void;
}) {
  const id = () => props.sessionId;
  const messages = () => queues.messages(id());
  const editing = () => queues.editing(id());
  const group = (name: Group) => inGroup(messages(), name);
  const waiting = () => messages().length - group("unsent").length;
  let list: HTMLDivElement | undefined;

  const [unfolded, setUnfolded] = createSignal<boolean | null>(null);
  createEffect(on([() => props.asking, id], () => setUnfolded(null), { defer: true }));
  const open = () => unfolded() ?? !props.asking;
  const [all, setAll] = createSignal(false);

  const [note, setNote] = createSignal<Note | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (next: Note | null) => {
    clearTimeout(noteTimer);
    setNote(next);
    if (next) noteTimer = setTimeout(() => setNote(null), NOTE_MS);
  };
  onCleanup(() => clearTimeout(noteTimer));

  // The text of a message Claude read while it was being edited stays here until the user decides.
  const [readEdit, setReadEdit] = createSignal<QueuedMessage | null>(null);
  createMemo<QueuedMessage | undefined>((before) => {
    const wanted = editing();
    if (!wanted) return undefined;
    const now = messages().find((message) => message.id === wanted);
    if (!now && before) {
      setReadEdit(before);
      queueMicrotask(() => queues.stopEditing(id()));
    }
    return now && { ...now };
  });

  const [spoken, setSpoken] = createSignal("");
  createEffect(
    on(waiting, (now, before) => {
      if (before === undefined || now === before) return;
      setSpoken(now ? waitingLabel(now) : "No messages waiting");
    }),
  );

  const rows = () => [...(list?.querySelectorAll<HTMLElement>("[data-queued]") ?? [])];
  const focusRow = (messageId: string | undefined) =>
    queueMicrotask(() => {
      const row = rows().find((element) => element.dataset.queued === messageId);
      if (row) row.focus();
      else props.onLeave();
    });
  props.ref?.(() => {
    if (!messages().length) return false;
    setUnfolded(true);
    setAll(true);
    focusRow(messages().at(-1)!.id);
    return true;
  });

  const remove = (message: QueuedMessage) => {
    const index = messages().findIndex((other) => other.id === message.id);
    const neighbour = messages()[index + 1] ?? messages()[index - 1];
    const hadFocus = !!list?.contains(document.activeElement);
    const removed = { ...message };
    queues.remove(id(), message.id);
    say({ text: "Message removed", undo: { message: removed, index } });
    if (hadFocus) focusRow(neighbour?.id);
  };
  const undo = ({ message, index }: NonNullable<Note["undo"]>) => {
    queues.restore(id(), message, index);
    say(null);
  };
  const move = (message: QueuedMessage, by: -1 | 1) => {
    const place = queues.move(id(), message.id, by);
    if (place === null) return;
    say({ text: `Moved to place ${place}` });
    focusRow(message.id);
  };
  const hold = (message: QueuedMessage, held: boolean) =>
    queues.place(id(), message.id, held ? "held" : "step", group(held ? "held" : "step").length);

  const drag = createRowDrag((messageId, target, index) => {
    queues.place(id(), messageId, target, index);
    say({ text: `Moved to place ${index + 1}` });
  });

  const [menu, setMenu] = createSignal<{ message: QueuedMessage; x: number; y: number; trigger?: HTMLElement } | null>(
    null,
  );
  const actions = (message: QueuedMessage): MenuAction[] => {
    const own = group(groupOf(message));
    const index = own.findIndex((other) => other.id === message.id);
    const list: MenuAction[] = [
      ...(isLinked(message.text)
        ? []
        : [{ label: "Edit", icon: icon(PENCIL), shortcut: "Enter", run: () => queues.edit(id(), message.id) }]),
      {
        label: "Move up",
        icon: icon(UP),
        shortcut: "Alt+↑",
        disabledReason: index === 0 ? "Already first" : undefined,
        run: () => move(message, -1),
      },
      {
        label: "Move down",
        icon: icon(DOWN),
        shortcut: "Alt+↓",
        disabledReason: index === own.length - 1 ? "Already last" : undefined,
        run: () => move(message, 1),
      },
    ];
    if (props.running && !message.unsent) {
      list.push(
        message.held
          ? { label: "Send after this step", icon: icon("M3.5 8.5l3 3 6-7"), run: () => hold(message, false) }
          : { label: "Hold until Claude finishes", icon: <ClockIcon />, run: () => hold(message, true) },
      );
    }
    if (props.canStop) {
      list.push({ label: "Stop and send now", icon: <StopSquare />, run: () => props.onSendNow(message.id) });
    } else if (!props.running && !props.atLimit) {
      list.push({ label: "Send now", icon: icon(UP), run: () => props.onSendNow(message.id) });
    }
    list.push({ label: "Remove", icon: <DenyIcon />, shortcut: "Del", danger: true, run: () => remove(message) });
    return list;
  };

  const onRowKey = (e: KeyboardEvent, message: QueuedMessage) => {
    if (e.target !== e.currentTarget) return;
    const shown = rows();
    const at = shown.indexOf(e.currentTarget as HTMLElement);
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) move(message, e.key === "ArrowUp" ? -1 : 1);
    else if (e.altKey || e.ctrlKey || e.metaKey) return;
    else if (e.key === "ArrowUp") shown[at - 1]?.focus();
    else if (e.key === "ArrowDown") {
      if (shown[at + 1]) shown[at + 1].focus();
      else props.onLeave();
    } else if (e.key === "Enter" && !isLinked(message.text)) queues.edit(id(), message.id);
    else if (e.key === "Delete") remove(message);
    else if (e.key === "Escape") props.onLeave();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const row = (message: QueuedMessage, first: () => boolean) => (
    <Show
      when={editing() !== message.id}
      fallback={
        <Editor
          message={message}
          read={false}
          onCancel={() => {
            queues.stopEditing(id());
            focusRow(message.id);
          }}
          onSave={(text, attachments) => {
            queues.saveEdit(id(), message.id, text, attachments);
            focusRow(message.id);
          }}
        />
      }
    >
      <div
        class="queue-row"
        classList={{
          dragged: drag.dragging() === message.id,
          "drop-before": drag.before() === message.id,
          "drop-after": drag.after() === message.id,
        }}
        role="listitem"
        tabindex="0"
        data-queued={message.id}
        data-group={groupOf(message)}
        onKeyDown={(e) => onRowKey(e, message)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ message, x: e.clientX, y: e.clientY });
        }}
      >
        <Show when={!message.unsent && waiting() > 1}>
          <span class="queue-grip" aria-hidden="true" onPointerDown={(e) => drag.start(e, message.id)}>
            {icon(GRIP)}
          </span>
        </Show>
        <Show when={message.held && !message.unsent}>
          <span class="queue-clock">
            <ClockIcon />
          </span>
        </Show>
        <Show when={message.attachments.length}>
          <AttachmentCount attachments={message.attachments} />
        </Show>
        <span class="queue-text" data-tip-cut data-tip={labelOf(shownPrompt(message.text), message.attachments)}>
          {labelOf(shownPrompt(message.text), message.attachments)}
        </span>
        <button
          type="button"
          class="queue-icon wide-only"
          aria-label="Move up"
          data-tip="Move up"
          disabled={first()}
          onClick={() => move(message, -1)}
        >
          {icon(UP)}
        </button>
        <Show when={!isLinked(message.text)}>
          <button
            type="button"
            class="queue-icon wide-only"
            aria-label="Edit"
            data-tip="Edit"
            onClick={() => queues.edit(id(), message.id)}
          >
            {icon(PENCIL)}
          </button>
        </Show>
        <button
          type="button"
          class="queue-icon wide-only"
          aria-label="Remove"
          data-tip="Remove"
          onClick={() => remove(message)}
        >
          {icon(CROSS)}
        </button>
        <Show when={props.canStop && !message.unsent}>
          <button type="button" class="queue-button quiet wide-only" onClick={() => props.onSendNow(message.id)}>
            Stop and send now
          </button>
        </Show>
        <button
          type="button"
          class="queue-icon queue-dots narrow-only"
          aria-label="More"
          aria-haspopup="menu"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            setMenu({ message, x: box.right - 232, y: box.bottom + 4, trigger: e.currentTarget });
          }}
        >
          {icon(DOTS)}
        </button>
      </div>
    </Show>
  );

  const foldButton = () => (
    <button
      type="button"
      class="queue-icon fold"
      classList={{ "narrow-only": !props.asking && open() }}
      aria-expanded={open()}
      aria-label={open() ? "Fold the list" : "Show waiting messages"}
      onClick={() => setUnfolded(!open())}
    >
      {icon(open() ? "M4 6l4 4 4-4" : "M4 10l4-4 4 4")}
    </button>
  );

  const when = () => {
    const one = waiting() === 1;
    if (props.atLimit) return "Sent once you raise the limit";
    if (props.paused) return `Claude reads ${one ? "it" : "them"} when the limit resets`;
    if (props.asking) return "· read after you answer";
    if (!group("step").length) return `Sent when Claude finishes`;
    return `Claude reads ${one ? "it" : "them"} after this step`;
  };
  const split = () => open() && !!group("step").length && !!group("held").length;
  const hidden = () => (all() ? 0 : Math.max(0, waiting() - SHOWN));
  const visible = (name: Group) => {
    if (name === "unsent" || all()) return group(name);
    const steps = group("step");
    return name === "step" ? steps.slice(0, SHOWN) : group("held").slice(0, Math.max(0, SHOWN - steps.length));
  };
  createEffect(() => waiting() <= SHOWN && setAll(false));

  const rowsOf = (name: Group): JSX.Element => (
    <For each={visible(name)}>{(message, index) => row(message, () => index() === 0)}</For>
  );

  return (
    <div class="queue-dock" ref={list}>
      <Show when={readEdit()} keyed>
        {(message) => (
          <div class="queue">
            <Editor
              message={message}
              read
              onCancel={() => {
                setReadEdit(null);
                props.onLeave();
              }}
              onSave={(text, attachments) => {
                setReadEdit(null);
                props.onSendNew(text, attachments);
                props.onLeave();
              }}
            />
          </div>
        )}
      </Show>
      <Show when={waiting()}>
        <section class="queue" aria-label="Messages waiting for Claude">
          <div class="queue-head">
            <Switch>
              <Match when={split()}>
                <b>After this step</b>
              </Match>
              <Match when={true}>
                <b class="wide-only">{waitingLabel(waiting())}</b>
                <b class="narrow-only">{waiting()} waiting</b>
                <span class="queue-when wide-only">{when()}</span>
              </Match>
            </Switch>
            <span class="queue-gap" />
            {foldButton()}
          </div>
          <Show when={open()}>
            <div class="queue-rows" role="list">
              {rowsOf("step")}
              <Show when={split() && visible("held").length}>
                <div class="queue-head" role="presentation">
                  <b>When Claude finishes</b>
                </div>
              </Show>
              {rowsOf("held")}
            </div>
            <Show when={hidden()}>
              <button type="button" class="queue-more" onClick={() => setAll(true)}>
                {hidden()} more
              </button>
            </Show>
          </Show>
        </section>
      </Show>
      <Show when={group("unsent").length}>
        <section class="queue" aria-label="Messages not sent">
          <div class="queue-head">
            <b>{unsentLabel(group("unsent").length)}</b>
            <span class="queue-when">· {ENDED_BY[queues.endedBy(id())]}</span>
          </div>
          <div class="queue-rows" role="list">
            {rowsOf("unsent")}
          </div>
          <div class="queue-foot">
            <button type="button" class="queue-button quiet" onClick={() => queues.removeUnsent(id())}>
              {removeLabel(group("unsent").length)}
            </button>
            <button type="button" class="queue-button" onClick={() => props.onSendUnsent()}>
              {sendLabel(group("unsent").length)}
            </button>
          </div>
        </section>
      </Show>
      <Show when={note()}>
        {(shown) => (
          <div class="queue-note" role="status">
            <span>{shown().text}</span>
            <Show when={shown().undo}>
              {(removed) => (
                <button type="button" class="queue-button quiet" onClick={() => undo(removed())}>
                  Undo
                </button>
              )}
            </Show>
          </div>
        )}
      </Show>
      <span class="queue-spoken" role="status">
        {spoken()}
      </span>
      <Show when={menu()} keyed>
        {(at) => (
          <SessionMenu
            label="Waiting message"
            at={at}
            trigger={at.trigger}
            actions={actions(at.message)}
            onClose={(refocus) => {
              setMenu(null);
              if (refocus) focusRow(at.message.id);
            }}
          />
        )}
      </Show>
    </div>
  );
}
