import { createResource, createSignal, onMount, Show } from "solid-js";
import { executeCommand, fullTime, timeOfDay } from "../../core";
import { AllowIcon, RestartIcon } from "../../ui/commandIcons";
import { type GoingBack } from "./checkpoints";
import { replaceNote, type GoOn, type Replace } from "./replace";
import "../../ui/Strip.css";
import "./Resend.css";

export const CopyIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 6h7v7H6zM3 10V3h7" />
  </svg>
);

const PencilIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 13l.7-2.8 7-7 2.1 2.1-7 7zM9.3 4.6l2.1 2.1" />
  </svg>
);

export const MessageTime = (props: { at: number }) => <time data-tip={fullTime(props.at)}>{timeOfDay(props.at)}</time>;

/** What can be done with a message the user sent. */
export function MessageTools(props: {
  text: string;
  sentAt: number | null;
  onEdit?(): void;
  onRewind?(anchor: DOMRect): void;
  blocked: string | null;
}) {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div class="message-tools">
      <Show when={props.sentAt}>{(at) => <MessageTime at={at()} />}</Show>
      <Show when={props.text}>
        <button
          type="button"
          aria-label={copied() ? "Copied" : "Copy"}
          data-tip={copied() ? "Copied" : "Copy"}
          onClick={() => void copy()}
        >
          <Show when={copied()} fallback={<CopyIcon />}>
            <AllowIcon />
          </Show>
        </button>
      </Show>
      <Show when={props.onEdit}>
        <button
          type="button"
          aria-label="Edit and send again"
          aria-disabled={!!props.blocked}
          data-tip={props.blocked ?? "Edit and send again"}
          onClick={() => !props.blocked && props.onEdit!()}
        >
          <PencilIcon />
        </button>
      </Show>
      <Show when={props.onRewind}>
        <button
          type="button"
          aria-label="Rewind to here"
          aria-disabled={!!props.blocked}
          data-tip={props.blocked ?? "Rewind to here"}
          onClick={(e) => !props.blocked && props.onRewind!(e.currentTarget.getBoundingClientRect())}
        >
          <RestartIcon />
        </button>
      </Show>
    </div>
  );
}

/** A sent message opened where it stands, to be changed and sent again. */
export function MessageEditor(props: {
  text: string;
  onText(text: string): void;
  /** Sent again with it, so the message may be left empty. */
  hasAttachments: boolean;
  replace: Replace;
  /** The folder and the checkpoint from before the message, when its files can go back. */
  files: { path: string; checkpoint: string } | null;
  onCancel(): void;
  onSend(putBack: boolean): Promise<void>;
}) {
  let input!: HTMLTextAreaElement;
  const [putBack, setPutBack] = createSignal(true);
  const [sending, setSending] = createSignal(false);
  const [failed, setFailed] = createSignal("");
  const [changed] = createResource(
    () => props.files,
    ({ path, checkpoint }) => executeCommand<GoingBack[]>("session.checkpointChanges", { path, checkpoint }),
  );
  const count = () => (changed.error ? 0 : (changed()?.length ?? 0));
  const ready = () =>
    !sending() && !changed.loading && props.replace.kind !== "no" && (!!props.text.trim() || props.hasAttachments);

  const send = async () => {
    if (!ready()) return;
    setSending(true);
    setFailed("");
    try {
      await props.onSend(putBack() && count() > 0);
    } catch (error) {
      setFailed(String(error).replace(/^Error: /, ""));
      setSending(false);
    }
  };

  onMount(() => {
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  });

  return (
    <div class="message-editor">
      <div class="message-editor-text" data-text={`${props.text} `}>
        <textarea
          ref={input}
          rows={1}
          aria-label="Edit your message"
          value={props.text}
          readOnly={sending()}
          onInput={(e) => props.onText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Escape") {
              e.stopPropagation();
              if (!sending()) props.onCancel();
            } else if (e.key === "Enter" && !e.shiftKey) void send();
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <Show when={count()}>
        <label class="message-editor-files">
          <input
            type="checkbox"
            checked={putBack()}
            disabled={sending()}
            onChange={(e) => setPutBack(e.currentTarget.checked)}
          />
          <span>
            Put the files back too
            <small>
              {count() === 1 ? "1 file" : `${count()} files`} changed since this message.{" "}
              {count() === 1 ? "It returns to how it was" : "They return to how they were"} before it.
            </small>
          </span>
        </label>
      </Show>
      <Show when={changed.error}>
        <p class="message-editor-note">Couldn't check which files changed, so they stay as they are.</p>
      </Show>
      <Show when={failed()}>
        <p class="message-editor-note failed" role="alert">
          {failed()}
        </p>
      </Show>
      <div class="message-editor-foot">
        <span>{replaceNote(props.replace)}</span>
        <button type="button" class="strip-button quiet" disabled={sending()} onClick={() => props.onCancel()}>
          Cancel
        </button>
        <button type="button" class="strip-button primary" disabled={!ready()} onClick={() => void send()}>
          Send again
        </button>
      </div>
    </div>
  );
}

/** Under a turn that ended early: go on from there, or run its message again. */
export function GoOnRow(props: { after: GoOn; detail: string; onGoOn(): void; onStartOver?(): void }) {
  return (
    <div class="go-on">
      <span classList={{ failed: props.after !== "stopped" }}>{props.detail}</span>
      <button type="button" class="strip-button" onClick={() => props.onGoOn()}>
        {props.after === "stopped" ? "Carry on" : "Try again"}
      </button>
      <Show when={props.onStartOver}>
        <button type="button" class="strip-button quiet" onClick={() => props.onStartOver!()}>
          Start over
        </button>
      </Show>
    </div>
  );
}
