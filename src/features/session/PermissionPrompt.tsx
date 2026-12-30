import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { shortcutOf } from "../../core";
import { DiffView } from "./DiffView";
import { fileDiff } from "./fileDiff";
import { highlight } from "./highlight";
import { Markdown } from "./Markdown";
import { leaveAnswered } from "./motion";
import { applyEditorText, editorText, inputEditor } from "./inputEditor";
import {
  alwaysAllowLabels,
  folderAsk,
  folderText,
  permissionKind,
  permissionNote,
  permissionPreview,
  permissionTitle,
  planText,
  startAsk,
  type PermissionKind,
} from "./permissions";
import { planChanges, planSteps, sameText, stepQuote, toggleQuote } from "./plan";
import type { PermissionReply, PermissionRequest } from "./protocol";
import { SessionsToStart } from "./SessionsToStart";
import { newSessions } from "./tools";
import "./PermissionPrompt.css";
import "./QuestionPrompt.css";

function KindIcon(props: { kind: PermissionKind }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <Switch fallback={<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z" />}>
        <Match when={props.kind === "command" || props.kind === "terminal"}>
          <path d="M3.5 4.5 7 8l-3.5 3.5M8.5 12h4" />
        </Match>
        <Match when={props.kind === "start"}>
          <path d="M5 3.5v9l7-4.5z" />
        </Match>
        <Match when={props.kind === "sessions" || props.kind === "message"}>
          <path d="M2.5 3h4v4h-4zM9.5 9h4v4h-4zM6.5 5h5v4M4.5 7v4h5" />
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

const DENY = { site: "Don't allow", act: "Don't allow", script: "Don't run" };

const SITE_CHOICES = [
  { project: true, title: "For this project", detail: "Take it back in Project settings" },
  { project: false, title: "Only this session", detail: "" },
];

// A half-written reason outlives the card, so switching sessions doesn't lose it.
const unsent = new Map<string, string>();

export function PermissionPrompt(props: {
  request: PermissionRequest;
  cwd: string;
  queued: number;
  answering: boolean;
  /** The subagent that asks, after the ones it was started by. */
  from?: string[];
  /** The plan this one replaces, when you sent that one back. */
  previousPlan?: string;
  /** How many more prompts one reason could cover. */
  others: number;
  onAnswer(reply: PermissionReply, others?: boolean): void;
  onReady?(controls: PromptControls): void;
  onGone?(controls: PromptControls): void;
}) {
  const id = createUniqueId();
  let dialog: HTMLDivElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  let reasonField: HTMLTextAreaElement | undefined;

  const [edited, setEdited] = createSignal<Record<string, unknown> | null>(null);
  const [draft, setDraft] = createSignal<string | null>(null);
  const [error, setError] = createSignal("");
  const [always, setAlways] = createSignal(false);
  const [reason, setReason] = createSignal(unsent.get(props.request.requestId) ?? null);
  const [everyone, setEveryone] = createSignal(false);

  const input = () => edited() ?? props.request.input;
  const shown = () => ({ ...props.request, input: input() });
  const editor = createMemo(() => inputEditor(props.request.toolName, props.request.input));
  const outside = () => props.request.outsideFolder;
  const kind = () => permissionKind(props.request.toolName);
  const terminal = () => kind() === "terminal";
  const starting = createMemo(() => (kind() === "sessions" ? newSessions(props.request.input) : []));
  const [leftOut, setLeftOut] = createSignal<ReadonlySet<number>>(new Set());
  const kept = createMemo(() => new Set(starting().flatMap((_, index) => (leftOut().has(index) ? [] : [index]))));
  const keep = (index: number, on: boolean) =>
    setLeftOut((all) => new Set(on ? [...all].filter((other) => other !== index) : [...all, index]));
  const nothingLeft = () => kind() === "sessions" && !kept().size;
  const starts = () => startAsk(props.request);
  const site = () => props.request.preview === "site";
  const [forProject, setForProject] = createSignal(true);
  const title = () => (outside() ? "Let Claude use another folder?" : permissionTitle(props.request, props.cwd));
  const note = () => (outside() ? undefined : permissionNote(props.request, title()));
  const diff = createMemo(() => fileDiff(shown()));
  const preview = () => permissionPreview(shown());
  const plan = () => planText(shown());
  const rules = () => alwaysAllowLabels(props.request.alwaysAllow ?? [], props.cwd);
  const offerAlways = () => !outside() && rules().length > 0 && !edited() && draft() === null && reason() === null;
  const steps = () => planSteps(plan());
  const changes = createMemo(() => (props.previousPlan ? planChanges(planSteps(props.previousPlan), steps()) : null));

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

  let answered: PermissionReply["decision"] | null = null;
  const answer = (reply: PermissionReply, others?: boolean) => {
    answered = reply.decision;
    props.onAnswer(reply, others);
  };
  // Still here once the answer went out means it never arrived.
  createEffect(
    on(
      () => props.answering,
      (sending) => !sending && (answered = null),
      { defer: true },
    ),
  );

  const allow = () => {
    if (nothingLeft()) return;
    if (leftOut().size) return answer({ decision: "allow", input: { ...props.request.input, keep: [...kept()] } });
    const current = edited();
    if (site()) answer(forProject() ? { decision: "allow", always: true } : { decision: "allow" });
    else if (current) answer({ decision: "allow", input: current });
    else answer(offerAlways() && always() ? { decision: "allow", always: true } : { decision: "allow" });
  };
  const addFolder = () => answer({ decision: "allow", folder: outside() });
  const openReason = () => {
    setReason("");
    queueMicrotask(() => reasonField?.focus());
  };
  const closeReason = () => {
    setReason(null);
    dialog?.focus();
  };
  const deny = () => (plan() ? openReason() : answer({ decision: "deny" }));
  const denyLabel = () => {
    if (kind() === "sessions") return "Don't start";
    if (kind() === "message") return "Don't send";
    if (starts()) return "Don't start";
    if (props.request.preview) return DENY[props.request.preview];
    return plan() ? "Keep planning" : "Deny";
  };
  const denied = () => (everyone() ? props.others + 1 : 1);
  const sendReason = () => {
    const words = reason()?.trim() ?? "";
    if (props.answering || (!words && !plan())) return;
    answer({ decision: "deny", ...(words && { reason: words }) }, everyone());
  };
  const quote = (index: number, step: string) => {
    setReason(toggleQuote(reason() ?? "", stepQuote(index, step)));
    reasonField?.focus();
    reasonField?.setSelectionRange(reasonField.value.length, reasonField.value.length);
  };
  const denyHint = () => ["Esc", shortcutOf("session.current.deny")].filter(Boolean).join(" or ");
  const controls: PromptControls = {
    allow: () => (outside() ? addFolder() : allow()),
    deny,
    editing: () => draft() !== null || reason() !== null,
  };
  props.onReady?.(controls);
  onCleanup(() => {
    props.onGone?.(controls);
    // The next prompt takes this place at once, and nothing may cover what it asks.
    if (dialog && answered && !props.queued)
      leaveAnswered(dialog, answered === "allow" ? "Approved" : plan() ? "Sent back" : "Denied", answered === "allow");
    const words = reason();
    if (words) unsent.set(props.request.requestId, words);
    else unsent.delete(props.request.requestId);
  });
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
        else if (reason() !== null) closeReason();
        else deny();
      }}
    >
      <div class="permission-head">
        <span class="permission-icon">
          <KindIcon kind={props.request.preview ? "web" : permissionKind(props.request.toolName)} />
        </span>
        <div class="permission-text">
          <Show when={props.from?.length}>
            <p class="permission-note">From subagent · {props.from!.join(", ")}</p>
          </Show>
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
      <Show when={draft() === null && reason() === null && changes()}>
        {(found) => (
          <ul class="permission-changes">
            <For each={found().changes}>
              {(change) =>
                change.kind === "same" ? (
                  <li>{sameText(change)}</li>
                ) : (
                  <li class="changed">
                    <span>{change.at}</span>
                    <b>{change.step}</b>
                    <span class="permission-tag">{change.kind === "new" ? "New" : "Changed"}</span>
                  </li>
                )
              }
            </For>
            <Show when={found().removed}>
              <li>{found().removed} fewer than before</li>
            </Show>
          </ul>
        )}
      </Show>
      <Show when={reason() !== null && steps().length}>
        <div class="permission-steps">
          <For each={steps()}>
            {(step, index) => {
              const quoted = () => !!reason()?.includes(stepQuote(index(), step));
              return (
                <button type="button" aria-pressed={quoted()} onClick={() => quote(index(), step)}>
                  <span>{index() + 1}</span>
                  <span>{step}</span>
                  <Show when={quoted()}>
                    <span class="permission-tag">Quoted</span>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>
      </Show>
      <Show when={draft() === null && !(reason() !== null && steps().length) && plan()}>
        {(text) => (
          <div class="permission-plan">
            <Markdown text={text()} />
          </div>
        )}
      </Show>
      <Show when={reason() === null && outside()}>
        {(folder) => (
          <>
            <pre class="permission-preview">
              <code>{folder()}</code>
            </pre>
            <p class="permission-note">{folderAsk(props.request)}</p>
          </>
        )}
      </Show>
      <Show when={!outside() && draft() === null && !diff() && preview()}>
        {(current) => (
          <pre class="permission-preview">
            <Show when={previewHtml()} fallback={<code>{current().text}</code>}>
              {(html) => <code innerHTML={html()} />}
            </Show>
          </pre>
        )}
      </Show>
      <Show when={starts()}>
        {(ask) => (
          <>
            <Show when={ask().was}>
              {(was) => (
                <div class="permission-line">
                  <span class="permission-note">Before, {folderText(was())}</span>
                  <pre class="permission-preview was">
                    <code>{was().command}</code>
                  </pre>
                </div>
              )}
            </Show>
            <div class="permission-line">
              <span class="permission-note">
                {ask().was ? "Now, " : "Runs "}
                {folderText(ask().now)}
              </span>
              <pre class="permission-preview">
                <code>{ask().now.command}</code>
              </pre>
            </div>
          </>
        )}
      </Show>
      <Show when={site() && reason() === null}>
        <div class="question-options" role="radiogroup" aria-label="For how long">
          <For each={SITE_CHOICES}>
            {(choice) => (
              <button
                type="button"
                class="question-option"
                role="radio"
                aria-checked={forProject() === choice.project}
                disabled={props.answering}
                onClick={() => setForProject(choice.project)}
              >
                <span class="question-radio" aria-hidden="true" />
                <span class="question-option-text">
                  <b>{choice.title}</b>
                  <Show when={choice.detail}>
                    <span>{choice.detail}</span>
                  </Show>
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={starting().length}>
        <SessionsToStart sessions={starting()} kept={kept()} disabled={props.answering} onKeep={keep} />
      </Show>
      <Show when={terminal() && reason() === null}>
        <p class="permission-note">It gets the last lines of that tab, up to 200. It can't type in it.</p>
      </Show>
      <Show when={reason() !== null}>
        <label class="permission-edit permission-reason">
          <span>{plan() ? "What should change in the plan?" : "What should Claude do instead?"}</span>
          <textarea
            ref={reasonField}
            value={reason() ?? ""}
            disabled={props.answering}
            onInput={(e) => setReason(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
              e.preventDefault();
              sendReason();
            }}
          />
        </label>
        <Show when={props.others > 0 && !plan()}>
          <label class="permission-always">
            <input type="checkbox" checked={everyone()} onChange={(e) => setEveryone(e.currentTarget.checked)} />
            <span>
              Also deny the {props.others === 1 ? "other prompt" : `${props.others} other prompts`} waiting here
            </span>
          </label>
        </Show>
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
          when={draft() === null && reason() === null}
          fallback={
            reason() !== null ? (
              <>
                <div class="permission-tools">
                  <button type="button" class="permission-link" disabled={props.answering} onClick={closeReason}>
                    Back
                  </button>
                </div>
                <button
                  type="button"
                  class="permission-allow"
                  disabled={props.answering || (!plan() && !reason()?.trim())}
                  onClick={sendReason}
                >
                  {plan() ? "Keep planning" : denied() > 1 ? `Deny ${denied()} and send` : "Deny and send"}
                </button>
              </>
            ) : (
              <>
                <button type="button" class="permission-deny" onClick={stopEditing}>
                  Cancel
                </button>
                <button type="button" class="permission-allow" onClick={saveEdit}>
                  Save changes
                </button>
              </>
            )
          }
        >
          <div class="permission-tools">
            <Show
              when={
                !outside() &&
                !terminal() &&
                !starts() &&
                !props.request.preview &&
                kind() !== "sessions" &&
                kind() !== "message"
              }
            >
              <button type="button" class="permission-link" disabled={props.answering} onClick={startEditing}>
                Edit
              </button>
            </Show>
            <Show when={edited()}>
              <button type="button" class="permission-link" disabled={props.answering} onClick={() => setEdited(null)}>
                Undo edit
              </button>
            </Show>
          </div>
          <Show when={!plan()}>
            <button type="button" class="permission-link" disabled={props.answering} onClick={openReason}>
              Deny and say why
            </button>
          </Show>
          <button type="button" class="permission-deny" data-tip={denyHint()} disabled={props.answering} onClick={deny}>
            {denyLabel()}
          </button>
          <Show when={outside()}>
            <button type="button" class="permission-deny" disabled={props.answering} onClick={allow}>
              {props.request.toolName === "Read" ? "Just this file" : "Just this once"}
            </button>
          </Show>
          <Show when={terminal()}>
            <button
              type="button"
              class="permission-deny"
              disabled={props.answering}
              onClick={() => answer({ decision: "allow", always: true })}
            >
              In this session
            </button>
          </Show>
          <button
            type="button"
            class="permission-allow"
            data-tip={shortcutOf("session.current.approve")}
            disabled={props.answering || nothingLeft()}
            onClick={() => (outside() ? addFolder() : allow())}
          >
            {outside()
              ? "Add folder"
              : plan()
                ? "Start building"
                : edited()
                  ? "Allow edited"
                  : terminal() || props.request.preview === "act"
                    ? "Allow once"
                    : starts()
                      ? "Allow and start"
                      : props.request.preview === "script"
                        ? "Run once"
                        : kind() === "message"
                          ? "Send"
                          : kind() === "sessions"
                            ? leftOut().size
                              ? `Start ${kept().size}`
                              : "Start"
                            : "Allow"}
          </button>
        </Show>
      </div>
    </div>
  );
}
