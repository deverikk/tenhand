import { invoke } from "@tauri-apps/api/core";
import { batch, createEffect, createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { executeCommand, shortcutOf, withShortcut } from "../../core";
import { AllowIcon, AtIcon, BackIcon, FileIcon, FolderIcon, SlashIcon } from "../../ui/commandIcons";
import { ClockIcon } from "../../ui/ClockIcon";
import { Spinner } from "../../ui/Spinner";
import { AttachmentTray } from "./AttachmentTiles";
import { isLongPaste, pastedName } from "./attachments";
import type { Tray } from "./attachmentTray";
import { ComposerMenu, rowId } from "./ComposerMenu";
import { createMentionMenu } from "./mentionMenu";
import { writtenAs } from "./mentions";
import { messageBox, type MessageBox } from "./messageBox";
import type { Mark } from "./messageMarks";
import { PastedPanel } from "./PastedPanel";
import { StopSquare } from "./QueueList";
import type { Recall } from "./recall";
import { SessionMenu } from "./SessionMenu";
import type { OwnCommand } from "./slashCommands";
import { createSlashMenu } from "./slashMenu";
import "./Composer.css";

/** When a message sent while Claude works goes out. */
export type SendWhen = "step" | "held" | "now";

const MENU_ID = "composer-menu";
const MENU_HEIGHT = 112;
const ADD_MENU_HEIGHT = 106;
const ADD_FOLDER_HEIGHT = 41;

interface ComposerProps {
  value: string;
  /** Where Claude works, which decides the files to mention. */
  folder: string;
  /** Where Claude starts, when that is elsewhere, which decides the commands there are. */
  commandsFolder?: string;
  /** The session being written to, which can't be mentioned in itself. */
  session?: string;
  /** Files the session read or changed, the last one first. */
  touched?(): string[];
  /** What commands such as /clear open here. */
  own?: Partial<Record<OwnCommand, () => void>>;
  tray: Tray;
  /** Waiting for an attachment to be ready before the message goes. */
  sending: boolean;
  onAttach(): void;
  /** Lets Claude use a folder besides the session's own. */
  onAddFolder?(): void;
  busy: boolean;
  stopping: boolean;
  /** Busy, but waiting for something: nothing moves. */
  paused?: boolean;
  // Writing still works while a plan limit holds Send back.
  held?: boolean;
  onInput(value: string): void;
  onSend(when: SendWhen): void;
  onStop(): void;
  /** Whether what Claude is doing can be stopped for a message. */
  canInterrupt?: boolean;
  /** Up in an empty box; returns whether it went anywhere. */
  onUp?(): boolean;
  /** Earlier messages, with the arrow keys. */
  recall?: Recall;
  /** What to say next, in grey while the box is empty. */
  suggestion?: string;
  onSuggestionGone?(): void;
  lead?: JSX.Element;
  tools?: JSX.Element;
  textareaRef?(el: HTMLTextAreaElement): void;
  formRef?(el: HTMLFormElement): void;
  dropHint?: string;
  placeholder?: string;
}

export function Composer(props: ComposerProps) {
  let textarea!: HTMLTextAreaElement;
  const filled = () => props.value.trim().length > 0 || props.tray.filled();
  const canSend = () => (props.busy || !props.held) && !props.sending && filled();
  const [openText, setOpenText] = createSignal<string | null>(null);
  let lastPaste: { id: string; text: string; value: string } | null = null;
  const [menu, setMenu] = createSignal<{ x: number; y: number } | null>(null);
  let more: HTMLButtonElement | undefined;

  const [caret, setCaret] = createSignal(0);
  const [focused, setFocused] = createSignal(false);
  const [adding, setAdding] = createSignal<{ x: number; y: number } | null>(null);
  let add!: HTMLButtonElement;
  let box: MessageBox | undefined;
  let form!: HTMLFormElement;
  let behind!: HTMLDivElement;
  let noted: HTMLDivElement | undefined;
  let area!: HTMLDivElement;
  const [noteMarks, setNoteMarks] = createSignal<Mark[]>([]);

  const changed = () =>
    batch(() => {
      props.onInput(textarea.value);
      setCaret(textarea.selectionStart);
      setFocused(true);
    });
  const noteCaret = () => setCaret(textarea.selectionStart);
  const own: Record<OwnCommand, (() => void) | undefined> = {
    model: () => form.querySelector<HTMLElement>(".options-trigger")?.click(),
    permissions: () => form.querySelector<HTMLElement>(".permission-trigger")?.click(),
    help: () => void executeCommand("settings.open", { section: "keyboard" }),
    context: props.own?.context,
    clear: props.own?.clear,
    get handoff() {
      return props.own?.handoff;
    },
  };
  const runOwn = (command: OwnCommand) => own[command]?.();
  const slash = createSlashMenu({
    text: () => props.value,
    caret,
    folder: () => props.commandsFolder ?? props.folder,
    own: () => (Object.keys(own) as OwnCommand[]).filter((name) => own[name]),
    onOwn: runOwn,
    replace(length, text) {
      const rest = textarea.value.slice(length);
      textarea.setRangeText(text && /^\s/.test(rest) ? text.trimEnd() : text, 0, length, "end");
      changed();
    },
  });
  const mention = createMentionMenu({
    text: () => props.value,
    caret,
    folder: () => props.folder,
    session: props.session,
    touched: () => props.touched?.() ?? [],
    attached: () =>
      props.tray
        .items()
        .filter(({ kind }) => kind === "text")
        .map(({ name }) => name),
    replace(start, end, text) {
      const spaced = text.endsWith(" ") && /\s/.test(textarea.value[end] ?? "");
      textarea.setRangeText(spaced ? text.trimEnd() : text, start, end, "end");
      changed();
    },
    addNote: props.tray.addNote,
  });
  const openMenu = () => (!focused() ? null : slash.open() ? slash : mention.open() ? mention : null);
  const marks = createMemo(() => {
    const started = slash.started();
    const ranges = mention.ranges().filter(({ start }) => !started || start >= started.length);
    return started ? [{ start: 0, end: started.length }, ...ranges] : ranges;
  });
  const startMention = () => {
    textarea.focus();
    const before = textarea.value.slice(0, textarea.selectionStart);
    insert(before && !/[\s(]$/.test(before) ? " @" : "@");
  };
  const startSlash = () => {
    textarea.focus();
    textarea.setRangeText(textarea.value ? "/ " : "/", 0, 0);
    textarea.setSelectionRange(1, 1);
    changed();
  };

  /** Whether the open menu took the key. */
  const menuKey = (e: KeyboardEvent): boolean => {
    const open = openMenu();
    if (!open) return false;
    const count = open.count();
    if (e.key === "Escape") {
      e.stopPropagation();
      open.shut();
      return true;
    }
    if (e.key === "Enter" && e.shiftKey) return (open.shut(), false);
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    if (open === mention && !e.shiftKey && mention.key(e)) return true;
    if (!count) return false;
    if (e.key === "ArrowDown") open.setAt((open.at() + 1) % count);
    else if (e.key === "ArrowUp") open.setAt((Math.max(open.at(), 0) + count - 1) % count);
    else if (e.key === "Tab" && !e.shiftKey) open.pick(Math.max(open.at(), 0));
    else if (e.key === "Enter" && open.at() >= 0) open.pick(open.at());
    else return false;
    return true;
  };

  /** A mention goes, and is stepped over, in one piece. */
  const mentionKey = (e: KeyboardEvent): boolean => {
    const { selectionStart: at, selectionEnd } = textarea;
    if (at !== selectionEnd || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    const mark = marks().find(({ start, end }) => (e.key === "ArrowRight" ? start === at : end === at));
    if (!mark) return false;
    if (e.key === "Backspace") {
      const written = props.value.slice(mark.start, mark.end);
      textarea.setRangeText("", mark.start, mark.end, "end");
      changed();
      const attached = props.tray.items().find(({ kind, name }) => kind === "text" && writtenAs(name) === written);
      if (attached && !props.value.includes(written)) props.tray.remove(attached.id);
      return true;
    }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return false;
    const to = e.key === "ArrowLeft" ? mark.start : mark.end;
    textarea.setSelectionRange(to, to);
    noteCaret();
    return true;
  };

  const recalled = () => {
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
    noteCaret();
    slash.shut();
    mention.shut();
    matchScroll();
  };
  const recallKey = (e: KeyboardEvent): boolean => {
    const { recall } = props;
    if (!recall || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.key === "Escape" && recall.leave()) {
      e.stopPropagation();
      return (recalled(), true);
    }
    const go = e.key === "ArrowUp" ? recall.earlier : e.key === "ArrowDown" && recall.active() ? recall.later : null;
    if (!go) return false;
    const { selectionStart: at, selectionEnd, value } = textarea;
    if (at !== selectionEnd) return false;
    // Only the browser knows where a wrapped line begins: a caret it can't move is on the first or last one.
    setTimeout(() => {
      if (value && (textarea.value !== value || textarea.selectionStart !== at)) return;
      if (go()) recalled();
    });
    return !value;
  };

  const suggestionKey = (e: KeyboardEvent): boolean => {
    const { suggestion } = props;
    if (!suggestion || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.key === "Escape") {
      e.stopPropagation();
      props.onSuggestionGone?.();
      return true;
    }
    if (e.key !== "Tab" && e.key !== "ArrowRight") return false;
    insert(suggestion);
    props.onSuggestionGone?.();
    return true;
  };

  const matchScroll = () => {
    behind.style.width = `${textarea.clientWidth}px`;
    behind.scrollTop = textarea.scrollTop;
    if (!noted) return;
    noted.style.width = behind.style.width;
    noted.scrollTop = textarea.scrollTop;
  };

  const send = (when: SendWhen) => {
    const command = slash.ownIn(props.value);
    if (command && !props.tray.filled()) {
      props.onInput("");
      return runOwn(command);
    }
    if (canSend()) props.onSend(when === "now" && !props.canInterrupt ? "step" : when);
  };

  onMount(() => {
    props.textareaRef?.(textarea);
    box = {
      textarea,
      form,
      area,
      marks: noteMarks,
      setMarks: setNoteMarks,
      replace(start, end, text) {
        if (props.sending) return;
        textarea.setRangeText(text, start, end, "end");
        changed();
        matchScroll();
      },
    };
    onCleanup(messageBox.add(box));
    textarea.focus();
  });
  createEffect(() => {
    const text = props.value;
    if (box) messageBox.wrote(box, text);
  });
  createEffect(() => {
    if (noteMarks().length) matchScroll();
  });

  const insert = (text: string) => {
    textarea.focus();
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
    changed();
  };
  const putInMessage = (id: string, text: string) => {
    props.tray.remove(id);
    setOpenText(null);
    insert(text);
  };

  const onPaste = async (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text/plain").replaceAll("\r\n", "\n");
    // Office copies a picture of the text along with it.
    if (text) {
      if (!isLongPaste(text)) return;
      e.preventDefault();
      lastPaste = { id: props.tray.addText(text), text, value: props.value };
      return;
    }
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    const paths = await invoke<string[]>("clipboard_files").catch(() => []);
    if (paths.length) return props.tray.addPaths(paths);
    for (const file of files) {
      if (file.type.startsWith("image/")) props.tray.addPicture(pastedName(file, new Date()), file);
    }
  };

  const undoPaste = () => {
    const pasted = lastPaste;
    lastPaste = null;
    if (!pasted || pasted.value !== props.value || !props.tray.items().some(({ id }) => id === pasted.id)) return false;
    putInMessage(pasted.id, pasted.text);
    return true;
  };

  const submit = (e: SubmitEvent) => {
    e.preventDefault();
    send("step");
  };

  return (
    <>
      <Show when={openText()} keyed>
        {(id) => (
          <PastedPanel
            tray={props.tray}
            id={id}
            onInsert={(text) => putInMessage(id, text)}
            onClose={() => {
              setOpenText(null);
              textarea.focus();
            }}
          />
        )}
      </Show>
      <form
        class="composer"
        classList={{ dropping: !!props.dropHint, busy: props.busy }}
        ref={(el) => {
          form = el;
          props.formRef?.(el);
        }}
        onSubmit={submit}
      >
        <Show when={props.dropHint}>
          <div class="drop-hint" aria-live="polite">
            {props.dropHint}
          </div>
        </Show>
        <Show when={props.busy && !props.paused}>
          <span class="composer-progress" aria-hidden="true">
            <span />
          </span>
        </Show>
        <Show when={props.tray.items().length}>
          <AttachmentTray
            items={props.tray.items()}
            onRemove={props.tray.remove}
            onOpenText={(id) => setOpenText((open) => (open === id ? null : id))}
            onLeave={() => textarea.focus()}
          />
        </Show>
        <Show when={openMenu() === slash}>
          <ComposerMenu
            id={MENU_ID}
            label="Commands and skills"
            mono
            groups={slash.groups()}
            at={slash.at()}
            onAt={slash.setAt}
            onPick={slash.pick}
          />
        </Show>
        <Show when={openMenu() === mention}>
          <ComposerMenu
            id={MENU_ID}
            label="Files, sessions, pull requests and issues"
            head={
              <Show when={mention.within()}>
                {(within) => (
                  <div class="composer-menu-head">
                    <button type="button" aria-label="Back" tabIndex={-1} onClick={mention.back}>
                      <BackIcon />
                    </button>
                    {within()}
                  </div>
                )}
              </Show>
            }
            groups={mention.groups()}
            at={mention.at()}
            onAt={mention.setAt}
            onPick={mention.pick}
          />
        </Show>
        <div class="composer-text" classList={{ suggesting: !!props.suggestion }} ref={area}>
          <div class="composer-behind" ref={behind} aria-hidden="true">
            <Show when={marks().length}>
              <For each={marks()}>
                {({ start, end }, i) => (
                  <>
                    {props.value.slice(marks()[i() - 1]?.end ?? 0, start)}
                    <mark>{props.value.slice(start, end)}</mark>
                  </>
                )}
              </For>
              {props.value.slice(marks().at(-1)!.end)}
              <span class="composer-ghost">{slash.started()?.ghost}</span>
            </Show>
          </div>
          <Show when={noteMarks().length}>
            <div class="composer-behind composer-notes" ref={(el) => (noted = el)} aria-hidden="true">
              <For each={noteMarks()}>
                {({ start, end, kind }, i) => (
                  <>
                    {props.value.slice(noteMarks()[i() - 1]?.end ?? 0, start)}
                    <span class={kind} data-mark>
                      {props.value.slice(start, end)}
                    </span>
                  </>
                )}
              </For>
              {props.value.slice(noteMarks().at(-1)?.end)}
            </div>
          </Show>
          <textarea
            ref={textarea}
            spellcheck={!messageBox.ownSpelling()}
            readOnly={props.sending}
            rows={1}
            aria-label="Message Claude"
            placeholder={
              props.suggestion ??
              props.placeholder ??
              (props.busy ? "Add something for Claude" : "Message Claude, / for commands, @ to mention")
            }
            aria-autocomplete="list"
            aria-controls={openMenu() ? MENU_ID : undefined}
            aria-activedescendant={
              openMenu()?.count() && openMenu()!.at() >= 0 ? rowId(MENU_ID, openMenu()!.at()) : undefined
            }
            onFocus={() => {
              setFocused(true);
              noteCaret();
              if (box) messageBox.focused(box);
            }}
            onBlur={() => setFocused(false)}
            onKeyUp={noteCaret}
            onClick={noteCaret}
            onScroll={matchScroll}
            value={props.value}
            onInput={() => {
              const before = props.value;
              props.recall?.edited();
              if (props.suggestion) props.onSuggestionGone?.();
              changed();
              matchScroll();
              if (box) messageBox.typed(box, before);
            }}
            onPaste={(e) => void onPaste(e)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (menuKey(e) || mentionKey(e) || suggestionKey(e)) return e.preventDefault();
              if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z" && undoPaste()) return e.preventDefault();
              const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
              if (e.key === "ArrowUp" && plain && !props.value && props.onUp?.()) return e.preventDefault();
              if (recallKey(e)) return e.preventDefault();
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              send(e.ctrlKey ? "now" : e.altKey ? "held" : "step");
            }}
          />
          <Show when={props.suggestion}>
            <button
              type="button"
              class="composer-suggestion"
              tabIndex={-1}
              data-tip="Use this suggestion, to change or send"
              onClick={() => {
                insert(props.suggestion!);
                props.onSuggestionGone?.();
              }}
            >
              Tab
            </button>
          </Show>
        </div>
        <div class="composer-bar">
          <div class="composer-lead">
            <button
              type="button"
              class="composer-add"
              ref={add}
              aria-label="Add"
              aria-haspopup="menu"
              aria-expanded={!!adding()}
              data-tip="Add files, commands or mentions"
              onClick={(e) => {
                if (adding()) return setAdding(null);
                const box = e.currentTarget.getBoundingClientRect();
                setAdding({ x: box.left, y: box.top - ADD_MENU_HEIGHT - (props.onAddFolder ? ADD_FOLDER_HEIGHT : 0) });
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 3.5v9M3.5 8h9" />
              </svg>
            </button>
            {props.lead}
          </div>
          <span class="composer-gap" />
          <Show when={props.recall?.label()}>
            {(label) => (
              <span class="composer-recall" role="status">
                {label()}
                <span> · Esc for your draft</span>
              </span>
            )}
          </Show>
          {props.tools}
          <Show when={props.busy}>
            <button
              type="button"
              class="send out"
              disabled={props.stopping}
              aria-label="Stop"
              data-tip={withShortcut("Stop", "session.current.stop")}
              onClick={() => props.onStop()}
            >
              <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
                <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
              </svg>
            </button>
          </Show>
          <Show when={props.busy && filled()}>
            <button
              type="button"
              class="send-more"
              ref={more}
              aria-label="More ways to send"
              aria-haspopup="menu"
              aria-expanded={!!menu()}
              data-tip="More ways to send"
              onClick={(e) => {
                if (menu()) return setMenu(null);
                const box = e.currentTarget.getBoundingClientRect();
                setMenu({ x: box.right - 296, y: box.top - MENU_HEIGHT });
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 6l4 4 4-4" />
              </svg>
            </button>
          </Show>
          <Show when={!props.busy || filled()}>
            <button type="submit" class="send" disabled={!canSend()} aria-label="Send">
              <Show when={!props.sending} fallback={<Spinner />}>
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                  <path
                    d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </Show>
            </button>
          </Show>
          <Show when={adding()} keyed>
            {(at) => (
              <SessionMenu
                label="Add"
                class="add-menu"
                at={at}
                trigger={add}
                actions={[
                  {
                    label: "Images or files",
                    icon: <FileIcon />,
                    shortcut: shortcutOf("session.current.attach"),
                    run: () => props.onAttach(),
                  },
                  { label: "Commands and skills", icon: <SlashIcon />, shortcut: "/", run: startSlash },
                  { label: "Mention something", icon: <AtIcon />, shortcut: "@", run: startMention },
                  ...(props.onAddFolder
                    ? [
                        {
                          label: "Let Claude use another folder…",
                          icon: <FolderIcon />,
                          separated: true,
                          run: () => props.onAddFolder!(),
                        },
                      ]
                    : []),
                ]}
                onClose={(refocus) => {
                  setAdding(null);
                  if (refocus) textarea.focus();
                }}
              />
            )}
          </Show>
          <Show when={menu()} keyed>
            {(at) => (
              <SessionMenu
                label="More ways to send"
                class="send-menu"
                at={at}
                trigger={more}
                actions={[
                  { label: "Send after this step", icon: <AllowIcon />, shortcut: "Enter", run: () => send("step") },
                  {
                    label: "Hold until Claude finishes",
                    icon: <ClockIcon />,
                    shortcut: "Alt+Enter",
                    run: () => send("held"),
                  },
                  {
                    label: "Stop and send now",
                    icon: <StopSquare />,
                    shortcut: "Ctrl+Enter",
                    disabledReason: props.canInterrupt ? undefined : "Nothing to stop right now",
                    run: () => send("now"),
                  },
                ]}
                onClose={(refocus) => {
                  setMenu(null);
                  if (refocus) textarea.focus();
                }}
              />
            )}
          </Show>
        </div>
      </form>
      <Show when={props.tray.failed()}>
        {(count) => (
          <p class="composer-left-out" role="alert">
            {count() === 1 ? "1 file" : `${count()} files`} won't be sent
          </p>
        )}
      </Show>
      <span class="queue-spoken" role="status">
        {props.tray.spoken()}
      </span>
      <span class="queue-spoken" role="status">
        {props.suggestion && `Suggestion: ${props.suggestion}. Tab to use it`}
      </span>
    </>
  );
}
