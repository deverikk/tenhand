import { createMemo, createUniqueId, Match, onMount, Show, Switch } from "solid-js";
import { DiffView } from "./DiffView";
import { fileDiff } from "./fileDiff";
import { highlight } from "./highlight";
import { permissionKind, permissionNote, permissionPreview, permissionTitle, type PermissionKind } from "./permissions";
import type { PermissionDecision, PermissionRequest } from "./protocol";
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
        <Match when={props.kind === "web"}>
          <circle cx="8" cy="8" r="5.5" />
          <path d="M2.5 8h11M8 2.5c1.6 1.6 2.2 3.4 2.2 5.5S9.6 11.9 8 13.5C6.4 11.9 5.8 10.1 5.8 8S6.4 4.1 8 2.5" />
        </Match>
      </Switch>
    </svg>
  );
}

export function PermissionPrompt(props: {
  request: PermissionRequest;
  cwd: string;
  queued: number;
  answering: boolean;
  onAnswer(decision: PermissionDecision): void;
}) {
  const id = createUniqueId();
  let dialog: HTMLDivElement | undefined;

  const title = () => permissionTitle(props.request, props.cwd);
  const note = () => permissionNote(props.request, title());
  const diff = createMemo(() => fileDiff(props.request));
  const preview = () => permissionPreview(props.request);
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
        if (e.key === "Escape" && !props.answering) {
          e.preventDefault();
          props.onAnswer("deny");
        }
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
      <Show when={diff()}>{(current) => <DiffView diff={current()} />}</Show>
      <Show when={!diff() && preview()}>
        {(current) => (
          <pre class="permission-preview">
            <Show when={previewHtml()} fallback={<code>{current().text}</code>}>
              {(html) => <code innerHTML={html()} />}
            </Show>
          </pre>
        )}
      </Show>
      <div class="permission-actions">
        <button type="button" class="permission-deny" disabled={props.answering} onClick={() => props.onAnswer("deny")}>
          Deny
        </button>
        <button
          type="button"
          class="permission-allow"
          disabled={props.answering}
          onClick={() => props.onAnswer("allow")}
        >
          Allow
        </button>
      </div>
    </div>
  );
}
