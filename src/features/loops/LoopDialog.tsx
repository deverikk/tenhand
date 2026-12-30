import { createMemo, createSignal, Index, onMount, Show, type JSX } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { Portal } from "solid-js/web";
import { exitDialog } from "../../ui/motion";
import { Segmented } from "../../ui/Segmented";
import { SelectMenu } from "../../ui/SelectMenu";
import { Switch } from "../../ui/SettingRow";
import { loadSavedModels, MODE_OPTIONS, type SessionMode } from "../session";
import { problemsOf, toDraft, toLoop, type Problems } from "./draft";
import { CrossIcon, PlusIcon } from "./icons";
import type { Listed } from "./loops";
import { loops } from "./store";
import "../../ui/Confirm.css";
import "./Loops.css";

function Row(props: { label: string; note?: string; error?: string; children: JSX.Element }) {
  return (
    <div class="loop-set">
      <span class="loop-set-text">
        <b>{props.label}</b>
        <Show when={props.error} fallback={<Show when={props.note}>{<span>{props.note}</span>}</Show>}>
          <span class="loop-wrong">{props.error}</span>
        </Show>
      </span>
      <span class="loop-set-controls">{props.children}</span>
    </div>
  );
}

export function LoopDialog(props: { loop: Listed | null; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let first!: HTMLInputElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const was = props.loop;
  const [draft, setDraft] = createStore(toDraft(was));
  const [touched, setTouched] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal("");
  const others = (loops.here() ?? []).filter((loop) => loop !== was).map(({ name }) => name);
  const problems = createMemo(() => problemsOf(draft, others));
  const shown = (field: keyof Problems) => {
    const problem = problems()[field];
    return problem && (touched() || !problem.empty) ? problem.text : undefined;
  };
  onMount(() => first.focus());

  const close = () => {
    props.onClose();
    returnTo?.focus();
  };
  const save = async () => {
    setTouched(true);
    if (saving() || Object.keys(problems()).length) return;
    setSaving(true);
    setError("");
    const edited = toLoop(draft);
    const had = new Set(was?.needs.map(({ name }) => name.toLowerCase()));
    const added = (edited.needs ?? []).map(({ name }) => name).filter((name) => !had.has(name.toLowerCase()));
    try {
      await loops.save(was?.name ?? null, edited, added);
      close();
    } catch (reason) {
      setError(String(reason).replace(/^Error: /, ""));
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      void save();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("input, textarea, button:not(:disabled)")].filter(
        (stop) => stop.tabIndex >= 0,
      );
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  const models = () => [
    { value: "", label: "Project default" },
    ...loadSavedModels()
      .filter((model) => model.value !== "default")
      .map((model) => ({ value: model.value, label: model.displayName })),
  ];
  const modes = [
    { value: "", label: "Project default" },
    ...MODE_OPTIONS.map(({ mode, label, detail }) => ({ value: mode as string, label, detail })),
  ];
  const labelOf = (options: { value: string; label: string }[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;

  const Small = (field: { value: string; label: string; width: number; wrong?: boolean; onInput(v: string): void }) => (
    <input
      class="loop-field short"
      style={{ width: `${field.width}px` }}
      aria-label={field.label}
      aria-invalid={field.wrong || undefined}
      value={field.value}
      onInput={(e) => field.onInput(e.currentTarget.value)}
    />
  );

  return (
    <Portal>
      <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
        <div class="confirm-scrim" onPointerDown={close} />
        <div
          class="confirm loop-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="loop-dialog-title"
          ref={dialog}
        >
          <h2 id="loop-dialog-title">{was ? "Change loop" : "New loop"}</h2>
          <div class="loop-fields">
            <label>
              <span class="loop-label">Name</span>
              <input
                class="loop-field"
                ref={first}
                value={draft.name}
                placeholder="Triage new issues"
                aria-invalid={!!shown("name") || undefined}
                onInput={(e) => setDraft("name", e.currentTarget.value)}
              />
              <Show when={shown("name")}>{(text) => <span class="loop-wrong">{text()}</span>}</Show>
            </label>
            <label>
              <span class="loop-label">What Claude should do</span>
              <textarea
                class="loop-field area"
                rows={4}
                value={draft.prompt}
                placeholder="Look at issue {id}, {title}. Label it, and look for duplicates."
                aria-invalid={!!shown("prompt") || undefined}
                onInput={(e) => setDraft("prompt", e.currentTarget.value)}
              />
              <Show
                when={shown("prompt")}
                fallback={
                  <span class="loop-hint">
                    <code>{"{id}"}</code>, <code>{"{title}"}</code> and <code>{"{why}"}</code> stand for the item found.
                  </span>
                }
              >
                {(text) => <span class="loop-wrong">{text()}</span>}
              </Show>
            </label>
            <label>
              <span class="loop-label">
                Check command <span class="loop-quiet">Optional</span>
              </span>
              <input
                class="loop-field mono"
                value={draft.check}
                placeholder="node scripts/find-work.mjs"
                spellcheck={false}
                onInput={(e) => setDraft("check", e.currentTarget.value)}
              />
              <span class="loop-hint">
                Prints JSON with the work it found, such as{" "}
                <code>{'{"work":[{"id":"12","title":"Login fails","why":"New"}]}'}</code>. Claude starts only when there
                is some. Without one, Claude starts each time.
              </span>
            </label>
            <div class="loop-group">
              <Row label="Every" error={shown("every")}>
                <Small label="Minutes" width={52} value={draft.every} onInput={(v) => setDraft("every", v)} />
                <span class="loop-quiet">minutes</span>
              </Row>
              <Row label="Only at some hours" error={shown("hours")}>
                <Show when={draft.limited}>
                  <Small label="From" width={62} value={draft.from} onInput={(v) => setDraft("from", v)} />
                  <span class="loop-quiet">to</span>
                  <Small label="To" width={62} value={draft.to} onInput={(v) => setDraft("to", v)} />
                </Show>
                <Switch
                  label="Only at some hours"
                  checked={draft.limited}
                  onChange={(limited) => setDraft("limited", limited)}
                />
              </Row>
              <Row
                label="Spend at most"
                note="It starts nothing new after that. Empty means no limit"
                error={shown("budget")}
              >
                <span class="loop-quiet">$</span>
                <Small label="Dollars a day" width={52} value={draft.budget} onInput={(v) => setDraft("budget", v)} />
                <span class="loop-quiet">a day</span>
              </Row>
            </div>
            <div class="loop-group">
              <Row label="Session">
                <Segmented
                  label="Session"
                  value={draft.session}
                  options={[
                    { value: "new", label: "New for each item" },
                    { value: "same", label: "Same one" },
                  ]}
                  onChange={(session) => setDraft("session", session)}
                />
              </Row>
              <Show when={draft.session === "new"}>
                <Row label="At once" error={shown("atOnce")}>
                  <Small label="At once" width={52} value={draft.atOnce} onInput={(v) => setDraft("atOnce", v)} />
                </Row>
              </Show>
              <Row label="In its own worktree" note="Your files stay as they are">
                <Switch
                  label="In its own worktree"
                  checked={draft.worktree}
                  onChange={(worktree) => setDraft("worktree", worktree)}
                />
              </Row>
            </div>
            <div class="loop-pair">
              <div>
                <span class="loop-label">Model</span>
                <SelectMenu
                  label="Model"
                  value={draft.model}
                  text={labelOf(models(), draft.model)}
                  options={models()}
                  onSelect={(model) => setDraft("model", model)}
                />
              </div>
              <div>
                <span class="loop-label">Permission mode</span>
                <SelectMenu
                  label="Permission mode"
                  value={draft.permissionMode}
                  text={labelOf(modes, draft.permissionMode)}
                  options={modes}
                  onSelect={(mode) => setDraft("permissionMode", mode as SessionMode | "")}
                />
              </div>
            </div>
            <div>
              <span class="loop-label">Things it needs</span>
              <Index each={draft.needs}>
                {(need, index) => (
                  <div class="loop-need">
                    <input
                      class="loop-field"
                      aria-label="What it needs"
                      placeholder="Test account sign-in"
                      value={need().name}
                      onInput={(e) => setDraft("needs", index, "name", e.currentTarget.value)}
                    />
                    <span class="loop-quiet">lasts</span>
                    <Small
                      label="Hours"
                      width={52}
                      value={need().hours}
                      onInput={(v) => setDraft("needs", index, "hours", v)}
                    />
                    <span class="loop-quiet">hours</span>
                    <button
                      type="button"
                      class="loop-button quiet icon small"
                      aria-label={`Remove ${need().name || "this"}`}
                      onClick={() => setDraft("needs", (all) => all.filter((_, other) => other !== index))}
                    >
                      <CrossIcon />
                    </button>
                  </div>
                )}
              </Index>
              <Show when={shown("needs")}>{(text) => <span class="loop-wrong">{text()}</span>}</Show>
              <div class="loop-add">
                <button
                  type="button"
                  class="loop-button quiet small"
                  onClick={() =>
                    setDraft(
                      "needs",
                      produce((all) => void all.push({ name: "", hours: "8" })),
                    )
                  }
                >
                  <PlusIcon />
                  Add
                </button>
                <span class="loop-quiet">Such as a sign-in that runs out</span>
              </div>
            </div>
          </div>
          <Show when={error()}>
            <p class="loop-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="confirm-foot">
            <span class="loop-quiet loop-saved">Saved in .tenhand/loops.json, shared with the project</span>
            <button type="button" class="confirm-cancel" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              class="confirm-action"
              disabled={saving() || (touched() && Object.keys(problems()).length > 0)}
              onClick={() => void save()}
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
