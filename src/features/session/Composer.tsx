import { invoke } from "@tauri-apps/api/core";
import { createSignal, onMount, Show, type JSX } from "solid-js";
import { withShortcut } from "../../core";
import { AllowIcon } from "../../ui/commandIcons";
import { ClockIcon } from "../../ui/ClockIcon";
import { Spinner } from "../../ui/Spinner";
import { AttachmentTray } from "./AttachmentTiles";
import { isLongPaste, pastedName } from "./attachments";
import type { Tray } from "./attachmentTray";
import { PastedPanel } from "./PastedPanel";
import { StopSquare } from "./QueueList";
import { SessionMenu } from "./SessionMenu";
import "./Composer.css";

/** When a message sent while Claude works goes out. */
export type SendWhen = "step" | "held" | "now";

const MENU_HEIGHT = 112;

interface ComposerProps {
  value: string;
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
  const send = (when: SendWhen) => {
    if (canSend()) props.onSend(when === "now" && !props.canInterrupt ? "step" : when);
  };

  onMount(() => {
    props.textareaRef?.(textarea);
    textarea.focus();
  });

  const insert = (text: string) => {
    textarea.focus();
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
    props.onInput(textarea.value);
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
        ref={(el) => props.formRef?.(el)}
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
        <textarea
          ref={textarea}
          readOnly={props.sending}
          rows={1}
          aria-label="Message Claude"
          placeholder={props.placeholder ?? (props.busy ? "Add something for Claude" : "Message Claude")}
          value={props.value}
          onInput={(e) => props.onInput(e.currentTarget.value)}
          onPaste={(e) => void onPaste(e)}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "z" && undoPaste()) return e.preventDefault();
            const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
            if (e.key === "ArrowUp" && plain && !props.value && props.onUp?.()) return e.preventDefault();
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            send(e.ctrlKey ? "now" : e.altKey ? "held" : "step");
          }}
        />
        <div class="composer-bar">
          <div class="composer-lead">
            <button
              type="button"
              class="composer-add"
              aria-label="Attach images or files"
              data-tip={withShortcut("Attach images or files", "session.current.attach")}
              onClick={() => props.onAttach()}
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
