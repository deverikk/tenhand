import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { executeCommand } from "../../core";
import { exitDialog } from "../../ui/motion";
import { releases, type Release, type ReleaseNote } from "./releases";
import { newsTitle, splitReleases } from "./whatsNew";
import "../../ui/Confirm.css";
import "./WhatsNewDialog.css";

export interface ShownNews {
  current: string;
  since?: string;
}

export function WhatsNewDialog(props: { news: ShownNews; onClose(): void }) {
  let dialog!: HTMLDivElement;
  let done!: HTMLButtonElement;
  let older: HTMLDivElement | undefined;
  const returnTo = document.activeElement as HTMLElement | null;
  const [unfolded, setUnfolded] = createSignal(false);
  const split = () => splitReleases(releases, props.news.current, props.news.since);
  onMount(() => done.focus());
  onCleanup(() => returnTo?.focus());

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      props.onClose();
    } else if (e.key === "Tab") {
      const stops = [...dialog.querySelectorAll<HTMLElement>("button, [tabindex='0']")];
      const index = stops.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      stops[(index + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    }
  };

  const open = ({ command, args }: NonNullable<ReleaseNote["show"]>) => {
    props.onClose();
    void executeCommand(command, args).catch((error) => console.error("[updates]", error));
  };

  const toggleEarlier = () => {
    setUnfolded(!unfolded());
    older?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div class="confirm-layer" ref={exitDialog} onKeyDown={onKeyDown}>
      <div class="confirm-scrim" onPointerDown={() => props.onClose()} />
      <div class="confirm whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title" ref={dialog}>
        <h2 id="whats-new-title">{newsTitle(split().shown, props.news.since)}</h2>
        <div class="whats-new-list" tabindex="0" role="region" aria-label="Release notes">
          <For each={split().shown}>
            {(release) => <Notes release={release} named={split().shown.length > 1} onOpen={open} />}
          </For>
          <Show when={unfolded()}>
            <div ref={older}>
              <For each={split().earlier}>{(release) => <Notes release={release} named onOpen={open} />}</For>
            </div>
          </Show>
        </div>
        <div class="confirm-foot">
          <Show when={split().earlier.length}>
            <button type="button" class="whats-new-earlier" aria-expanded={unfolded()} onClick={toggleEarlier}>
              Earlier versions
            </button>
          </Show>
          <button type="button" class="confirm-action" ref={done} onClick={() => props.onClose()}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function Notes(props: { release: Release; named: boolean; onOpen(show: NonNullable<ReleaseNote["show"]>): void }) {
  return (
    <section>
      <Show when={props.named}>
        <h3 class="whats-new-version">{props.release.version}</h3>
      </Show>
      <ul class="whats-new-notes">
        <For each={props.release.notes}>
          {(note) => (
            <li>
              <span class="whats-new-text">
                <strong>{note.title}</strong>
                <span>{note.text}</span>
              </span>
              <Show when={note.show}>
                {(show) => (
                  <button type="button" class="update-button" onClick={() => props.onOpen(show())}>
                    {show().label}
                  </button>
                )}
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.release.fixes?.length}>
        <div class="whats-new-fixes">
          <strong>Fixed</strong>
          <ul>
            <For each={props.release.fixes}>{(fix) => <li>{fix}</li>}</For>
          </ul>
        </div>
      </Show>
    </section>
  );
}
