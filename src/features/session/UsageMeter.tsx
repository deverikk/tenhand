import { createSignal, For, onCleanup, Show } from "solid-js";
import type { ModelOption } from "./protocol";
import { formatCost, formatTokens, modelName, modelTokens, totalTokens, type SessionUsage } from "./usage";
import { exitOnClose } from "../../ui/motion";
import "../../ui/Menu.css";
import "./UsageMeter.css";

export function UsageMeter(props: { usage: SessionUsage; models: ModelOption[] }) {
  let root!: HTMLDivElement;
  let trigger!: HTMLButtonElement;
  let panel: HTMLDivElement | undefined;
  const [open, setOpen] = createSignal(false);

  const onOutside = (e: PointerEvent) => {
    if (!root.contains(e.target as Node)) close();
  };

  const show = () => {
    setOpen(true);
    addEventListener("pointerdown", onOutside, true);
    queueMicrotask(() => panel?.focus());
  };

  function close(refocus = false) {
    setOpen(false);
    removeEventListener("pointerdown", onOutside, true);
    if (refocus) trigger.focus();
  }
  onCleanup(() => removeEventListener("pointerdown", onOutside, true));

  const summary = () => `${formatCost(props.usage.costUSD)} · ${formatTokens(totalTokens(props.usage))} tokens`;

  return (
    <div class="usage" ref={root}>
      <button
        type="button"
        class="menu-trigger usage-trigger"
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={open()}
        aria-label={`Session usage: ${summary()}`}
        onClick={() => (open() ? close() : show())}
      >
        <span>{summary()}</span>
      </button>
      <Show when={open()}>
        <div
          class="menu usage-panel"
          role="dialog"
          aria-label="Session usage"
          tabIndex={-1}
          ref={(el) => {
            panel = el;
            exitOnClose(el);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            close(true);
          }}
        >
          <p class="menu-label">This session</p>
          <For each={props.usage.models}>
            {(spend) => (
              <section class="usage-model">
                <h3>
                  <span>{modelName(props.models, spend.model)}</span>
                  <span>{formatCost(spend.costUSD)}</span>
                </h3>
                <dl>
                  <dt>Input</dt>
                  <dd>{formatTokens(spend.input)}</dd>
                  <dt>Output</dt>
                  <dd>{formatTokens(spend.output)}</dd>
                  <dt>Cache read</dt>
                  <dd>{formatTokens(spend.cacheRead)}</dd>
                  <dt>Cache write</dt>
                  <dd>{formatTokens(spend.cacheWrite)}</dd>
                  <dt>Total</dt>
                  <dd>{formatTokens(modelTokens(spend))}</dd>
                </dl>
              </section>
            )}
          </For>
          <p class="usage-note">Estimated at API prices.</p>
        </div>
      </Show>
    </div>
  );
}
