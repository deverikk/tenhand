import { createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { executeCommand } from "../../core";
import { Spinner } from "../../ui/Spinner";
import {
  clockTime,
  filesChanged,
  markerText,
  type Checkpoint,
  type GoingBack,
  type Placed,
  type RewindChoice,
} from "./checkpoints";
import { shownPrompt } from "./linkedText";
import "./Rewind.css";

export interface RewindTarget {
  number: number;
  checkpoint: Checkpoint;
  anchor: DOMRect;
}

const RewindIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M3 8a5 5 0 1 0 1.5-3.5M3 3v2.5h2.5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
);

export function CheckpointMark(props: { placed: Placed; canRewind: boolean; onRewind(anchor: DOMRect): void }) {
  return (
    <div class="checkpoint-mark" data-tip={shownPrompt(props.placed.checkpoint.prompt).split("\n")[0]}>
      <span class="checkpoint-in">
        <span class="checkpoint-diamond" aria-hidden="true" />
        {markerText(props.placed)}
        <Show when={props.canRewind}>
          <button
            type="button"
            class="checkpoint-rewind"
            onClick={(e) => props.onRewind(e.currentTarget.getBoundingClientRect())}
          >
            <RewindIcon />
            Rewind…
          </button>
        </Show>
      </span>
    </div>
  );
}

export function CheckpointsPanel(props: {
  checkpoints: Checkpoint[];
  nowFiles: number;
  nowPrompt: string | null;
  checkedAt: number;
  selected: string | null;
  canRewind: boolean;
  onSelect(target: RewindTarget): void;
  onClose(): void;
}) {
  const newestFirst = () => props.checkpoints.map((checkpoint, index) => ({ checkpoint, number: index + 1 })).reverse();
  return (
    <aside class="checkpoints" aria-label="Checkpoints">
      <div class="checkpoints-head">
        Checkpoints
        <span class="checkpoints-count">{props.checkpoints.length}</span>
        <button type="button" class="checkpoints-close" aria-label="Close checkpoints" onClick={() => props.onClose()}>
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </button>
      </div>
      <ol class="checkpoints-list">
        <li class="checkpoint-item now">
          <span class="checkpoint-mk">
            <i />
          </span>
          <span class="checkpoint-body">
            <b>Now</b>
            <Show when={props.nowPrompt}>{(prompt) => <span>{prompt().split("\n")[0]}</span>}</Show>
            <span>
              {clockTime(props.checkedAt)} · {props.nowFiles ? `${filesChanged(props.nowFiles)} changed` : "no changes"}
            </span>
          </span>
        </li>
        <For each={newestFirst()}>
          {({ checkpoint, number }) => (
            <li>
              <button
                type="button"
                class="checkpoint-item"
                classList={{ selected: props.selected === checkpoint.id }}
                disabled={!props.canRewind}
                title={props.canRewind ? undefined : "Wait for Claude to finish before rewinding"}
                onClick={(e) => props.onSelect({ number, checkpoint, anchor: e.currentTarget.getBoundingClientRect() })}
              >
                <span class="checkpoint-mk">
                  <span class="checkpoint-diamond" aria-hidden="true" />
                </span>
                <span class="checkpoint-body">
                  <b>Checkpoint {number}</b>
                  <span>{shownPrompt(checkpoint.prompt).split("\n")[0]}</span>
                  <span>
                    {clockTime(checkpoint.at)} ·{" "}
                    {number === 1 || !checkpoint.files ? "no changes" : `${filesChanged(checkpoint.files)} changed`}
                  </span>
                </span>
              </button>
            </li>
          )}
        </For>
      </ol>
      <p class="checkpoints-note">
        One checkpoint before every message you send. They live outside git: no commits, no stashes, nothing on your
        branch.
      </p>
    </aside>
  );
}

const CHOICES: { value: RewindChoice; title: string; detail: string }[] = [
  { value: "both", title: "Code and conversation", detail: "Files go back, and the later messages are removed." },
  { value: "code", title: "Code only", detail: "Keep the chat, put the files back." },
  { value: "conversation", title: "Conversation only", detail: "Keep the files, continue the chat from here." },
];

const WIDTH = 430;

export function RewindPopover(props: {
  target: RewindTarget;
  path: string;
  /** Why the conversation can't go back to this checkpoint, if it can't. */
  conversationBlocked: string | null;
  onClose(): void;
  onRewind(choice: RewindChoice): Promise<void>;
}) {
  let popover!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [choice, setChoice] = createSignal<RewindChoice>(props.conversationBlocked ? "code" : "both");
  const [working, setWorking] = createSignal(false);
  const [error, setError] = createSignal("");
  const [files] = createResource(
    () => ({ path: props.path, checkpoint: props.target.checkpoint.id }),
    (args) => executeCommand<GoingBack[]>("session.checkpointChanges", args),
  );
  const [place, setPlace] = createSignal({ left: 0, top: 0 });

  const position = () => {
    const anchor = props.target.anchor;
    const height = popover.offsetHeight;
    const left = Math.min(
      Math.max(8, anchor.left - (anchor.left > innerWidth - 320 ? WIDTH + 8 : 0)),
      innerWidth - WIDTH - 8,
    );
    const below = anchor.bottom + 6;
    const top = below + height > innerHeight - 8 ? Math.max(8, anchor.top - height - 6) : below;
    setPlace({ left, top });
  };

  onMount(() => {
    position();
    popover.focus();
    const observer = new ResizeObserver(position);
    observer.observe(popover);
    onCleanup(() => observer.disconnect());
  });
  onCleanup(() => returnTo?.focus());

  const touchesCode = () => choice() !== "conversation";
  const nothingToDo = () => choice() === "code" && files()?.length === 0;

  const rewind = async () => {
    if (working() || nothingToDo()) return;
    setWorking(true);
    setError("");
    try {
      await props.onRewind(choice());
      props.onClose();
    } catch (failure) {
      setError(String(failure));
      setWorking(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      props.onClose();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void rewind();
    }
  };

  return (
    <Portal>
      <div class="rewind-layer" onKeyDown={onKeyDown}>
        <div class="rewind-scrim" onClick={() => !working() && props.onClose()} />
        <div
          ref={popover}
          class="rewind"
          role="dialog"
          aria-label={`Rewind to checkpoint ${props.target.number}`}
          tabindex="-1"
          style={{ left: `${place().left}px`, top: `${place().top}px`, width: `${WIDTH}px` }}
        >
          <h3>Rewind to checkpoint {props.target.number}?</h3>
          <p class="rewind-lead">
            Before "
            {shownPrompt(props.target.checkpoint.prompt)
              .split("\n")[0]
              .replace(/[.!?]+$/, "")}
            ".
          </p>
          <div class="rewind-options" role="radiogroup" aria-label="What to rewind">
            <For each={CHOICES}>
              {(option) => {
                const blocked = () => (option.value === "code" ? null : props.conversationBlocked);
                return (
                  <button
                    type="button"
                    role="radio"
                    class="rewind-option"
                    classList={{ on: choice() === option.value }}
                    aria-checked={choice() === option.value}
                    disabled={!!blocked() || working()}
                    title={blocked() ?? undefined}
                    onClick={() => setChoice(option.value)}
                  >
                    <span class="rewind-radio" aria-hidden="true" />
                    <span>
                      <b>{option.title}</b>
                      <span>{blocked() ?? option.detail}</span>
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
          <Show when={touchesCode()}>
            <div class="rewind-files">
              <span class="rewind-files-label">Files that go back</span>
              <Show
                when={!files.loading}
                fallback={
                  <span class="rewind-files-note">
                    <Spinner /> Checking files…
                  </span>
                }
              >
                <Show when={!files.error} fallback={<span class="rewind-files-note">Couldn't list the files.</span>}>
                  <Show
                    when={files()?.length}
                    fallback={<span class="rewind-files-note">None. The files already match this checkpoint.</span>}
                  >
                    <For each={files()!.slice(0, 8)}>
                      {(file) => (
                        <div class="rewind-file">
                          <span class={`rewind-st s-${file.status}`}>{file.status}</span>
                          <span class="rewind-path" title={file.path}>
                            {file.path}
                          </span>
                          <Show when={file.added !== null}>
                            <span class="rewind-lines">
                              <span class="added">+{file.added}</span> <span class="removed">−{file.removed}</span>
                            </span>
                          </Show>
                        </div>
                      )}
                    </For>
                    <Show when={files()!.length > 8}>
                      <span class="rewind-files-note">and {files()!.length - 8} more</span>
                    </Show>
                  </Show>
                </Show>
              </Show>
            </div>
          </Show>
          <Show when={error()}>
            <p class="rewind-error" role="alert">
              {error()}
            </p>
          </Show>
          <div class="rewind-foot">
            <span class="rewind-hint">
              {touchesCode() ? "Now is saved first, so you can come back." : "The files stay as they are."}
            </span>
            <button type="button" class="rewind-btn quiet" disabled={working()} onClick={() => props.onClose()}>
              Cancel
            </button>
            <button
              type="button"
              class="rewind-btn primary"
              disabled={working() || nothingToDo()}
              onClick={() => void rewind()}
            >
              <Show when={working()} fallback={<RewindIcon />}>
                <Spinner />
              </Show>
              Rewind
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
