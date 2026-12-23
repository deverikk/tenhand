import { invoke } from "@tauri-apps/api/core";
import { batch, createSignal, onMount, Show, type JSX } from "solid-js";
import { executeCommand, shortcutOf, withShortcut } from "../../core";
import { AllowIcon, FileIcon, SlashIcon } from "../../ui/commandIcons";
import { ClockIcon } from "../../ui/ClockIcon";
import { Spinner } from "../../ui/Spinner";
import { AttachmentTray } from "./AttachmentTiles";
import { isLongPaste, pastedName } from "./attachments";
import type { Tray } from "./attachmentTray";
import { ComposerMenu, rowId } from "./ComposerMenu";
import { PastedPanel } from "./PastedPanel";
import { StopSquare } from "./QueueList";
import { SessionMenu } from "./SessionMenu";
import type { OwnCommand } from "./slashCommands";
import { createSlashMenu } from "./slashMenu";
import "./Composer.css";

/** When a message sent while Claude works goes out. */
export type SendWhen = "step" | "held" | "now";

const MENU_HEIGHT = 112;
const ADD_MENU_HEIGHT = 76;

interface ComposerProps {
  value: string;
  /** Where Claude works, which decides the commands there are. */
  folder: string;
  /** What commands such as /clear open here. */
  own?: Partial<Record<OwnCommand, () => void>>;
  tray: Tray;
  /** Waiting for an attachment to be ready before the message goes. */
  sending: boolean;
  onAttach(): void;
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
  let form!: HTMLFormElement;
  let behind!: HTMLDivElement;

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
  };
  const runOwn = (command: OwnCommand) => own[command]?.();
  const slash = createSlashMenu({
    text: () => props.value,
    caret,
    folder: () => props.folder,
    own: () => (Object.keys(own) as OwnCommand[]).filter((name) => own[name]),
    onOwn: runOwn,
    replace(length, text) {
      const rest = textarea.value.slice(length);
      textarea.setRangeText(text && /^\s/.test(rest) ? text.trimEnd() : text, 0, length, "end");
      changed();
    },
  });
  const slashOpen = () => focused() && slash.open();
  const startSlash = () => {
    textarea.focus();
    textarea.setRangeText(textarea.value ? "/ " : "/", 0, 0);
    textarea.setSelectionRange(1, 1);
    changed();
  };

  /** Whether the open menu took the key. */
  const menuKey = (e: KeyboardEvent): boolean => {
    if (!slashOpen()) return false;
    const count = slash.count();
    if (e.key === "Escape") {
      e.stopPropagation();
      slash.shut();
      return true;
    }
    if (e.key === "Enter" && e.shiftKey) return (slash.shut(), false);
    if (!count || e.ctrlKey || e.altKey || e.metaKey) return false;
    if (e.key === "ArrowDown") slash.setAt((slash.at() + 1) % count);
    else if (e.key === "ArrowUp") slash.setAt((Math.max(slash.at(), 0) + count - 1) % count);
    else if (e.key === "Tab" && !e.shiftKey) slash.pick(Math.max(slash.at(), 0));
    else if (e.key === "Enter" && slash.at() >= 0) slash.pick(slash.at());
    else return false;
    return true;
  };

  const matchScroll = () => {
    behind.style.width = `${textarea.clientWidth}px`;
    behind.scrollTop = textarea.scrollTop;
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
    textarea.focus();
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
        <Show when={slashOpen()}>
          <ComposerMenu
            id="slash-menu"
            label="Commands and skills"
            mono
            groups={slash.groups()}
            at={slash.at()}
            onAt={slash.setAt}
            onPick={slash.pick}
          />
        </Show>
        <div class="composer-text">
          <div class="composer-behind" ref={behind} aria-hidden="true">
            <Show when={slash.started()}>
              {(started) => (
                <>
                  <mark>{props.value.slice(0, started().length)}</mark>
                  {props.value.slice(started().length)}
                  <span class="composer-ghost">{started().ghost}</span>
                </>
              )}
            </Show>
          </div>
          <textarea
            ref={textarea}
            readOnly={props.sending}
            rows={1}
            aria-label="Message Claude"
            placeholder={
              props.placeholder ?? (props.busy ? "Add something for Claude" : "Message Claude, / for commands")
            }
            aria-autocomplete="list"
            aria-controls={slashOpen() ? "slash-menu" : undefined}
            aria-activedescendant={slashOpen() && slash.at() >= 0 ? rowId("slash-menu", slash.at()) : undefined}
            onFocus={() => {
              setFocused(true);
              noteCaret();
            }}
            onBlur={() => setFocused(false)}
            onKeyUp={noteCaret}
            onClick={noteCaret}
            onScroll={matchScroll}
            value={props.value}
            onInput={() => {
              changed();
              matchScroll();
            }}
            onPaste={(e) => void onPaste(e)}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (menuKey(e)) return e.preventDefault();
              if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z" && undoPaste()) return e.preventDefault();
              const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
              if (e.key === "ArrowUp" && plain && !props.value && props.onUp?.()) return e.preventDefault();
              if (e.key !== "Enter" || e.shiftKey) return;
              e.preventDefault();
              send(e.ctrlKey ? "now" : e.altKey ? "held" : "step");
            }}
          />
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
              data-tip="Add files or a command"
              onClick={(e) => {
                if (adding()) return setAdding(null);
                const box = e.currentTarget.getBoundingClientRect();
                setAdding({ x: box.left, y: box.top - ADD_MENU_HEIGHT });
              }}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 3.5v9M3.5 8h9" />
              </svg>
            </button>
            {props.lead}
          </div>
          <span class="composer-gap" />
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
    </>
  );
}
