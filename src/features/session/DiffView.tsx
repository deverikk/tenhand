import { For, Show } from "solid-js";
import type { DiffLine, FileDiff } from "./fileDiff";
import "./DiffView.css";

const MAX_LINES = 400;

const SIGN = { add: "+", remove: "−", context: " " } as const;

function clip(hunks: DiffLine[][]) {
  let left = MAX_LINES;
  const shown: DiffLine[][] = [];
  for (const hunk of hunks) {
    if (left <= 0) break;
    shown.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  const total = hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  return { shown, hidden: Math.max(0, total - MAX_LINES) };
}

export function DiffView(props: { diff: FileDiff }) {
  const view = () => clip(props.diff.hunks);

  return (
    <div class="diff" classList={{ numbered: props.diff.numbered }}>
      <div class="diff-stats">
        <Show when={props.diff.newFile}>
          <span class="diff-tag">New file</span>
        </Show>
        <span class="diff-added">+{props.diff.added}</span>
        <span class="diff-removed">−{props.diff.removed}</span>
      </div>
      <div class="diff-body">
        <div class="diff-rows" role="table" aria-label="Changes">
          <For each={view().shown}>
            {(hunk, index) => (
              <>
                <Show when={index() > 0}>
                  <div class="diff-gap" role="row" aria-label="Unchanged lines skipped" />
                </Show>
                <For each={hunk}>
                  {(line) => (
                    <div class="diff-line" classList={{ [line.kind]: true }} role="row">
                      <Show when={props.diff.numbered}>
                        <span class="diff-no" role="cell">
                          {line.oldLine ?? ""}
                        </span>
                        <span class="diff-no" role="cell">
                          {line.newLine ?? ""}
                        </span>
                      </Show>
                      <span class="diff-sign" role="cell" aria-label={line.kind === "context" ? undefined : line.kind}>
                        {SIGN[line.kind]}
                      </span>
                      <span class="diff-text" role="cell">
                        {line.text}
                      </span>
                    </div>
                  )}
                </For>
              </>
            )}
          </For>
        </div>
        <Show when={view().hidden}>
          <p class="diff-more">{view().hidden} more lines not shown</p>
        </Show>
      </div>
    </div>
  );
}
