import { invoke } from "@tauri-apps/api/core";
import { createSignal, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Segmented } from "../../ui/Segmented";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { whenDrafted } from "../board/pull";
import { DraftOffer } from "../board/DraftOffer";
import { Markdown } from "../session/Markdown";
import { changedPart, editKey, isUnsaved, pullEdits, whyNot, type Edit, type Written } from "./pullEdit";
import type { PullDetail } from "./pulls";
import "./PullEdit.css";

type View = "write" | "preview";

/** The title as a field, where the title stood. */
export function PullTitleField(props: { repo: string; number: number }) {
  const key = () => editKey(props.repo, props.number);
  return (
    <input
      class="pe-title"
      aria-label="Title"
      value={pullEdits.of(key())?.after.title ?? ""}
      ref={(input) => queueMicrotask(() => input.focus())}
      onInput={(event) => pullEdits.write(key(), { title: event.currentTarget.value })}
    />
  );
}

export function PullEditor(props: { repo: string; project: string; pull: PullDetail; onSaved(): Promise<unknown> }) {
  const { repo, pull } = props;
  const key = editKey(repo, pull.number);
  const edit = () => pullEdits.of(key) ?? { before: pull, after: pull };
  const [view, setView] = createSignal<View>("write");
  const [saving, setSaving] = createSignal(false);
  const [failed, setFailed] = createSignal<string>();
  const [theirs, setTheirs] = createSignal<Written>();
  const [drafting, setDrafting] = createSignal(false);
  const [draftError, setDraftError] = createSignal<string>();
  const [offer, setOffer] = createSignal<string>();

  const save = async () => {
    const { before, after }: Edit = edit();
    if (saving() || !after.title.trim()) return;
    if (!isUnsaved(edit())) return finish();
    setSaving(true);
    setFailed(undefined);
    try {
      const found = await invoke<Written | null>("github_save_pull", { repo, number: pull.number, before, after });
      if (found) return void setTheirs(found);
      await props.onSaved();
      finish();
    } catch (error) {
      setFailed(whyNot(error));
    } finally {
      setSaving(false);
    }
  };
  const finish = () => pullEdits.drop(key);
  const cancel = async () => {
    const sure =
      !isUnsaved(edit()) ||
      (await askConfirm({
        title: "Throw away your changes?",
        body: `What you wrote for #${pull.number} isn't saved on GitHub.`,
        action: "Throw away",
        danger: true,
      }));
    if (sure) finish();
  };

  const draftAgain = async () => {
    setDrafting(true);
    setDraftError(undefined);
    setOffer(undefined);
    try {
      setOffer(
        await whenDrafted((requestId) =>
          invoke("redraft_pull_description", {
            project: props.project,
            number: pull.number,
            base: props.pull.base,
            headSha: props.pull.headSha,
            title: edit().after.title,
            current: edit().after.body,
            requestId,
          }),
        ),
      );
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : String(error));
    } finally {
      setDrafting(false);
    }
  };

  const useMine = () => {
    pullEdits.seen(key, theirs()!);
    setTheirs(undefined);
    void save();
  };
  const useTheirs = async () => {
    await props.onSaved();
    finish();
  };

  return (
    <Show
      when={!theirs()}
      fallback={
        <Versions
          theirs={theirs()!}
          mine={edit().after}
          repo={repo}
          onTheirs={() => void useTheirs()}
          onMine={useMine}
          onBack={() => {
            pullEdits.seen(key, theirs()!);
            setTheirs(undefined);
          }}
        />
      }
    >
      <section class="pe-editor" aria-label="Edit the description">
        <div class="pe-tools">
          <Segmented
            label="Description"
            value={view()}
            options={[
              { value: "write", label: "Write" },
              { value: "preview", label: "Preview" },
            ]}
            onChange={setView}
          />
          <span class="pr-gap" />
          <Show when={props.project}>
            <button type="button" class="pr-button quiet" disabled={drafting() || saving()} onClick={draftAgain}>
              <Show when={drafting()}>
                <Spinner />
              </Show>
              {drafting() ? "Claude is drafting…" : "Draft again with Claude"}
            </button>
          </Show>
        </div>
        <Show
          when={view() === "write"}
          fallback={
            <div class="pe-preview">
              <Show when={edit().after.body.trim()} fallback={<p class="pe-quiet">No description.</p>}>
                <Markdown text={edit().after.body} repo={repo} chips />
              </Show>
            </div>
          }
        >
          <textarea
            class="pe-body"
            aria-label="Description"
            value={edit().after.body}
            readOnly={saving()}
            onInput={(event) => pullEdits.write(key, { body: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !event.ctrlKey) return;
              event.preventDefault();
              void save();
            }}
          />
        </Show>
        <Show when={offer()}>
          {(text) => (
            <DraftOffer
              text={text()}
              onUse={() => {
                pullEdits.write(key, { body: text() });
                setOffer(undefined);
              }}
              onKeep={() => setOffer(undefined)}
            />
          )}
        </Show>
        <Show when={draftError()}>
          {(message) => (
            <Strip failed title="Couldn't draft it again" body={message()} onDismiss={() => setDraftError(undefined)} />
          )}
        </Show>
        <Show when={saving()}>
          <Strip title="Saving on GitHub" icon={<Spinner />} />
        </Show>
        <Show when={failed()}>
          {(message) => (
            <Strip failed title={`Couldn't save the ${changedPart(edit())}`} body={`${message()}. Your text is kept`}>
              <button type="button" class="strip-button" onClick={() => void save()}>
                Try again
              </button>
            </Strip>
          )}
        </Show>
        <div class="pe-foot">
          <button type="button" class="pr-button quiet" disabled={saving()} onClick={() => void cancel()}>
            Cancel
          </button>
          <button
            type="button"
            class="pr-button primary small"
            disabled={saving() || !edit().after.title.trim()}
            onClick={() => void save()}
          >
            Save on GitHub
          </button>
        </div>
      </section>
    </Show>
  );
}

function Versions(props: {
  theirs: Written;
  mine: Written;
  repo: string;
  onTheirs(): void;
  onMine(): void;
  onBack(): void;
}) {
  const Version = (version: { name: string; text: Written; action: string; onUse(): void }) => (
    <article class="pr-desc">
      <header class="pr-desc-head pe-version-head">
        <b>{version.name}</b>
        <span class="pr-gap" />
        <button type="button" class="pr-button sunk" onClick={() => version.onUse()}>
          {version.action}
        </button>
      </header>
      <div class="pr-desc-body">
        <p class="pe-version-title">{version.text.title}</p>
        <Markdown text={version.text.body} repo={props.repo} chips />
      </div>
    </article>
  );
  return (
    <section class="pe-editor" aria-label="Choose a version">
      <Strip
        failed
        title="Someone changed this on GitHub meanwhile"
        body="Nothing is saved yet. Choose which one stays"
      >
        <button type="button" class="strip-button quiet" onClick={() => props.onBack()}>
          Edit mine
        </button>
      </Strip>
      <Version name="On GitHub now" text={props.theirs} action="Keep this one" onUse={props.onTheirs} />
      <Version name="Yours" text={props.mine} action="Save mine" onUse={props.onMine} />
    </section>
  );
}
