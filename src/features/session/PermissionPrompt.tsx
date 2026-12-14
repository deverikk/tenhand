import { createMemo, createSignal, createUniqueId, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { shortcutOf } from "../../core";
import { DiffView } from "./DiffView";
import { fileDiff } from "./fileDiff";
import { highlight } from "./highlight";
import { Markdown } from "./Markdown";
import { applyEditorText, editorText, inputEditor } from "./inputEditor";
import {
  alwaysAllowLabels,
  permissionKind,
  permissionNote,
  permissionPreview,
  permissionTitle,
  planText,
  type PermissionKind,
} from "./permissions";
import type { PermissionReply, PermissionRequest } from "./protocol";
import "./PermissionPrompt.css";

function KindIcon(props: { kind: PermissionKind }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <Switch fallback={<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z" />}>
        <Match when={props.kind === "command"}>
          <path d="M3.5 4.5 7 8l-3.5 3.5M8.5 12h4" />
        </Match>
        <Match when={props.kind === "file"}>
          <path d="M4 2.5h5l3 3v8H4zM9 2.5v3h3" />
        </Match>
        <Match when={props.kind === "plan"}>
          <path d="M6 4.5h7M6 8h7M6 11.5h7M3 4.5h.5M3 8h.5M3 11.5h.5" />
        </Match>
        <Match when={props.kind === "web"}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M2.5 8h11M8 2.5c1.6 1.6 2.2 3.4 2.2 5.5S9.6 11.9 8 13.5C6.4 11.9 5.8 10.1 5.8 8S6.4 4.1 8 2.5" />
        </Match>
      </Switch>
    </svg>
  );
}

export interface PromptControls {
  allow(): void;
  deny(): void;
  editing(): boolean;
}

export function PermissionPrompt(props: {
  request: PermissionRequest;
  cwd: string;
  queued: number;
  answering: boolean;
  onAnswer(reply: PermissionReply): void;
  onReady?(controls: PromptControls): void;
  onGone?(controls: PromptControls): void;
}) {
  const id = createUniqueId();
  let dialog: HTMLDivElement | undefined;
  let field: HTMLTextAreaElement | undefined;

  const [edited, setEdited] = createSignal<Record<string, unknown> | null>(null);
  const [draft, setDraft] = createSignal<string | null>(null);
  const [error, setError] = createSignal("");
  const [always, setAlways] = createSignal(false);

  const input = () => edited() ?? props.request.input;
  const shown = () => ({ ...props.request, input: input() });
  const editor = createMemo(() => inputEditor(props.request.toolName, props.request.input));
  const title = () => permissionTitle(props.request, props.cwd);
  const note = () => permissionNote(props.request, title());
  const diff = createMemo(() => fileDiff(shown()));
  const preview = () => permissionPreview(shown());
  const plan = () => planText(shown());
  const rules = () => alwaysAllowLabels(props.request.alwaysAllow ?? [], props.cwd);
  const offerAlways = () => rules().length > 0 && !edited() && draft() === null;

  const startEditing = () => {
    setDraft(editorText(editor(), input()));
    setError("");
    queueMicrotask(() => field?.focus());
  };

  const stopEditing = () => {
    setDraft(null);
    dialog?.focus();
  };

  const saveEdit = () => {
    const result = applyEditorText(editor(), props.request.input, draft() ?? "");
    if (result.error !== undefined) return setError(result.error);
    setEdited(JSON.stringify(result.input) === JSON.stringify(props.request.input) ? null : result.input);
    stopEditing();
  };

  const allow = () => {
    const current = edited();
    if (current) props.onAnswer({ decision: "allow", input: current });
    else props.onAnswer(offerAlways() && always() ? { decision: "allow", always: true } : { decision: "allow" });
  };
  const deny = () => props.onAnswer({ decision: "deny" });
  const denyHint = () => ["Esc", shortcutOf("session.current.deny")].filter(Boolean).join(" or ");
  const controls: PromptControls = { allow, deny, editing: () => draft() !== null };
  props.onReady?.(controls);
  onCleanup(() => props.onGone?.(controls));
  const previewHtml = () => {
    const current = preview();
    return current?.language ? highlight(current.text, current.language) : null;
  };

  onMount(() => {
    // Don't pull focus out of a draft the user is typing; Enter there must never approve.
    const active = document.activeElement;
    if (!(active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement)) dialog?.focus();
  });

  return (
    <div
      ref={dialog}
      class="permission"
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={note() ? `${id}-note` : undefined}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || props.answering) return;
        e.preventDefault();
        if (draft() !== null) stopEditing();
        else deny();
      }}
    >
      <div class="permission-head">
        <span class="permission-icon">
          <KindIcon kind={permissionKind(props.request.toolName)} />
        </span>
        <div class="permission-text">
          <h2 class="permission-title" id={`${id}-title`}>
            {title()}
          </h2>
          <Show when={note()}>
            <p class="permission-note" id={`${id}-note`}>
              {note()}
            </p>
          </Show>
        </div>
        <Show when={props.queued > 1}>
          <span class="permission-count">1 of {props.queued}</span>
        </Show>
      </div>
      <Show when={draft() !== null}>
        <label class="permission-edit">
          <span class="permission-edit-label">{editor().label}</span>
          <textarea
            ref={field}
            value={draft() ?? ""}
            spellcheck={false}
            aria-invalid={Boolean(error())}
            aria-describedby={error() ? `${id}-error` : undefined}
            onInput={(e) => {
              setDraft(e.currentTarget.value);
              setError("");
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                saveEdit();
              }
            }}
          />
        </label>
        <Show when={error()}>
          <p class="permission-error" id={`${id}-error`} role="alert">
            {error()}
          </p>
        </Show>
      </Show>
      <Show when={draft() === null && diff()}>{(current) => <DiffView diff={current()} />}</Show>
      <Show when={draft() === null && plan()}>
        {(text) => (
          <div class="permission-plan">
            <Markdown text={text()} />
          </div>
        )}
      </Show>
      <Show when={draft() === null && !diff() && preview()}>
        {(current) => (
          <pre class="permission-preview">
            <Show when={previewHtml()} fallback={<code>{current().text}</code>}>
              {(html) => <code innerHTML={html()} />}
            </Show>
          </pre>
        )}
      </Show>
      <Show when={offerAlways()}>
        <label class="permission-always">
          <input
            type="checkbox"
            checked={always()}
            disabled={props.answering}
            onChange={(e) => setAlways(e.currentTarget.checked)}
          />
          <span>
            Don't ask again in this project for <For each={rules()}>{(rule) => <code>{rule}</code>}</For>
          </span>
        </label>
      </Show>
      <div class="permission-actions">
        <Show
          when={draft() === null}
          fallback={
            <>
              <button type="button" class="permission-deny" onClick={stopEditing}>
                Cancel
              </button>
              <button type="button" class="permission-allow" onClick={saveEdit}>
                Save changes
              </button>
            </>
          }
        >
          <div class="permission-tools">
            <button type="button" class="permission-link" disabled={props.answering} onClick={startEditing}>
              Edit
            </button>
            <Show when={edited()}>
              <button type="button" class="permission-link" disabled={props.answering} onClick={() => setEdited(null)}>
                Undo edit
              </button>
            </Show>
          </div>
          <button type="button" class="permission-deny" data-tip={denyHint()} disabled={props.answering} onClick={deny}>
            {plan() ? "Keep planning" : "Deny"}
          </button>
          <button
            type="button"
            class="permission-allow"
            data-tip={shortcutOf("session.current.approve")}
            disabled={props.answering}
            onClick={allow}
          >
            {plan() ? "Start building" : edited() ? "Allow edited" : "Allow"}
          </button>
        </Show>
      </div>
    </div>
  );
}
