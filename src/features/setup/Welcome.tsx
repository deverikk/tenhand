import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { reducedMotion } from "../../ui/motion";
import { Segmented } from "../../ui/Segmented";
import { appearance, THEME_LABELS, THEMES } from "../settings/appearance";
import { Keys } from "./Keys";
import { bindingOf, stepAt, tourSteps } from "./tour";
import { demos } from "./TourDemos";
import "../../ui/Confirm.css";
import "./Welcome.css";

export interface WelcomeProps {
  /** Opened later by hand, it goes straight to the tour. */
  touring?: boolean;
  /** This PC still misses something, which comes next. */
  missing: boolean;
  onDone(): void;
}

const LEAVE_MS = 160;

export function Welcome(props: WelcomeProps) {
  let root!: HTMLDivElement;
  const returnTo = document.activeElement as HTMLElement | null;
  const [step, setStep] = createSignal<number | null>(props.touring ? 0 : null);
  const [forward, setForward] = createSignal(true);
  const [leaving, setLeaving] = createSignal(false);

  const finish = () => {
    if (leaving()) return;
    setLeaving(true);
    setTimeout(() => props.onDone(), reducedMotion() ? 0 : LEAVE_MS);
  };
  const goTo = (index: number) => {
    setForward(index >= (step() ?? -1));
    setStep(stepAt(index));
  };
  const next = () => (step() === tourSteps.length - 1 ? finish() : goTo((step() ?? -1) + 1));

  const trapTab = (e: KeyboardEvent) => {
    const stops = [...root.querySelectorAll<HTMLElement>("button")].filter(
      (button) => button.tabIndex >= 0 && button.offsetParent,
    );
    const index = stops.indexOf(document.activeElement as HTMLElement);
    const to = index < 0 && e.shiftKey ? stops.length - 1 : index + (e.shiftKey ? -1 : 1);
    e.preventDefault();
    stops[(to + stops.length) % stops.length]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // The title bar stays usable, and what it opens keeps its own keys.
    if (target !== document.body && !root.contains(target)) return;
    // On the document, so the app's own shortcuts stay quiet even when nothing here has focus.
    e.stopPropagation();
    if (e.defaultPrevented) return;
    const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
    if (e.key === "Escape") finish();
    else if (e.key === "Tab" && !e.ctrlKey) trapTab(e);
    else if (e.key === "ArrowRight" && plain && step() !== null) goTo(step()! + 1);
    else if (e.key === "ArrowLeft" && plain && step() !== null) goTo(step()! - 1);
    else return;
    e.preventDefault();
  };
  onMount(() => {
    document.addEventListener("keydown", onKeyDown);
    // On the first start this mounts before the window's content is attached, when nothing can take focus.
    queueMicrotask(() => root.querySelector<HTMLElement>("[data-first]")?.focus());
  });
  onCleanup(() => {
    document.removeEventListener("keydown", onKeyDown);
    returnTo?.focus();
  });

  return (
    <div
      class="welcome"
      classList={{ leaving: leaving() }}
      role="dialog"
      aria-modal="true"
      aria-label={step() === null ? "Welcome to Tenhand" : "A tour of Tenhand"}
      ref={root}
    >
      <Show when={step() !== null} fallback={<Hello onTour={next} onSkip={finish} />}>
        <Tour
          step={step()!}
          forward={forward()}
          byHand={!!props.touring}
          missing={props.missing}
          onGo={goTo}
          onNext={next}
          onClose={finish}
        />
      </Show>
    </div>
  );
}

function Hello(props: { onTour(): void; onSkip(): void }) {
  return (
    <div class="hello">
      <svg class="hello-mark" viewBox="0 0 256 256" aria-hidden="true">
        <rect width="256" height="256" rx="60" fill="#1D1D1F" />
        <rect
          x="2"
          y="2"
          width="252"
          height="252"
          rx="58"
          fill="none"
          stroke="rgb(255 255 255 / 0.12)"
          stroke-width="4"
        />
        <g transform="translate(128 130) scale(0.8) translate(-128 -130)">
          <path
            class="hello-bar"
            d="M56 36 H200 A32 32 0 0 1 200 100 H160 L96 36 V100 H56 A32 32 0 0 1 56 36 Z"
            fill="#C8A97A"
          />
          <path class="hello-stem" d="M96 36 L160 100 V192 A32 32 0 0 1 96 192 Z" fill="#F5F5F7" />
        </g>
      </svg>
      <h1>Welcome to Tenhand</h1>
      <p>Run Claude Code agents side by side, and always see which one needs you.</p>
      <Segmented
        label="Theme"
        value={appearance.value().theme}
        options={THEMES.map((value) => ({ value, label: THEME_LABELS[value] }))}
        onChange={(theme) => appearance.update({ theme, ownTheme: null })}
      />
      <div class="hello-actions">
        <button type="button" class="welcome-button primary" data-first onClick={() => props.onTour()}>
          Take the tour
        </button>
        <button type="button" class="welcome-button quiet" onClick={() => props.onSkip()}>
          Skip
        </button>
      </div>
      <small>{tourSteps.length} short steps. You can take it any time from Settings › Setup.</small>
    </div>
  );
}

function Tour(props: {
  step: number;
  forward: boolean;
  byHand: boolean;
  missing: boolean;
  onGo(index: number): void;
  onNext(): void;
  onClose(): void;
}) {
  const [seen, setSeen] = createSignal(new Set<number>());
  const [replay, setReplay] = createSignal(0);
  const last = () => props.step === tourSteps.length - 1;
  const nextLabel = () => (!last() ? "Next" : props.byHand ? "Done" : props.missing ? "Set up this PC" : "Start");
  createEffect(
    on(
      () => props.step,
      (_, left) => left !== undefined && setSeen((all) => new Set(all).add(left)),
    ),
  );
  let nextButton!: HTMLButtonElement;
  onMount(() => queueMicrotask(() => nextButton.focus()));

  return (
    <div class="tour">
      <nav class="tour-list" aria-label="Tour steps" style={{ "--step": props.step }}>
        <span class="tour-here" aria-hidden="true" />
        <For each={tourSteps}>
          {(step, i) => (
            <button
              type="button"
              aria-current={i() === props.step ? "step" : undefined}
              onClick={() => props.onGo(i())}
            >
              {step.name}
              <Show when={seen().has(i()) && i() !== props.step}>
                <svg viewBox="0 0 16 16" role="img" aria-label="Seen">
                  <path d="m3.5 8.5 3 3 6-7" />
                </svg>
              </Show>
            </button>
          )}
        </For>
      </nav>
      <div class="tour-main" style={{ "--from": props.forward ? "16px" : "-16px" }}>
        <Show when={tourSteps[props.step]} keyed>
          {(step) => (
            <>
              <div class="tour-stage">
                <Show when={replay() + 1} keyed>
                  <Dynamic component={demos[step.id]} />
                </Show>
                <button
                  type="button"
                  class="tour-replay"
                  aria-label="Play again"
                  data-tip="Play again"
                  onClick={() => setReplay(replay() + 1)}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.5h-2.5" />
                  </svg>
                </button>
              </div>
              <div class="tour-text">
                <h2>{step.title}</h2>
                <p>{step.text}</p>
                <ul>
                  <For each={step.hints}>
                    {(hint) => (
                      <li>
                        <span>{hint.text}</span>
                        <Show when={bindingOf(hint)}>{(binding) => <Keys binding={binding()} />}</Show>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </>
          )}
        </Show>
        <div class="tour-foot">
          <Show when={props.byHand || !last()}>
            <button type="button" class="welcome-button quiet tour-skip" onClick={() => props.onClose()}>
              {props.byHand ? "Close" : "Skip the tour"}
            </button>
          </Show>
          <span
            class="tour-count"
            role="status"
            aria-label={`Step ${props.step + 1} of ${tourSteps.length}: ${tourSteps[props.step].title}`}
          >
            {props.step + 1} of {tourSteps.length}
          </span>
          <button
            type="button"
            class="welcome-button"
            aria-disabled={props.step === 0}
            onClick={() => props.step && props.onGo(props.step - 1)}
          >
            Back
          </button>
          <button type="button" class="welcome-button primary" ref={nextButton} onClick={() => props.onNext()}>
            {nextLabel()}
          </button>
        </div>
      </div>
    </div>
  );
}
