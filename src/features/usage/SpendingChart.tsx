import { createSignal, For, Show } from "solid-js";
import { shortAmount } from "../session/spending";
import { formatTokens } from "../session/usage";
import { axisLabels, dayDate, dollarsAndCents, niceTop, type Day } from "./spending";
import "./SpendingChart.css";

const dayName = (day: string) =>
  dayDate(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export function SpendingChart(props: { days: Day[]; total: number }) {
  let plot!: HTMLDivElement;
  const [pointed, setPointed] = createSignal<string | null>(null);
  const [reached, setReached] = createSignal<string | null>(null);

  const last = () => props.days.length - 1;
  const highest = () => props.days.reduce((top, day) => (day.costUsd > top.costUsd ? day : top));
  const top = () => niceTop(highest().costUsd);
  const indexOf = (day: string | null) => props.days.findIndex((one) => one.day === day);
  const shown = () => indexOf(pointed());
  const tabStop = () => (indexOf(reached()) < 0 ? last() : indexOf(reached()));
  const middle = (index: number) => ((index + 0.5) / props.days.length) * 100;

  const summary = () => {
    const quiet = props.days.filter(({ tokens, costUsd }) => !tokens && !costUsd).length;
    const without = quiet ? ` ${quiet} day${quiet === 1 ? "" : "s"} without use.` : "";
    return `Total ${dollarsAndCents(props.total)}. Highest day ${dayName(highest().day)}, ${dollarsAndCents(highest().costUsd)}.${without}`;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") return void setPointed(null);
    const from = tabStop();
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last() }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    plot.querySelectorAll("button")[Math.min(last(), Math.max(0, to))]?.focus();
  };

  return (
    <div class="spend-chart" classList={{ dense: props.days.length > 31 }}>
      <div class="spend-scale" aria-hidden="true">
        <For each={[1, 0.5, 0]}>
          {(part) => <span style={{ top: `${(1 - part) * 100}%` }}>{shortAmount(top() * part)}</span>}
        </For>
      </div>
      <div
        class="spend-plot"
        role="group"
        aria-label={`Cost per day, last ${props.days.length} days`}
        ref={plot}
        onKeyDown={onKeyDown}
        onPointerLeave={() => setPointed(null)}
      >
        <span class="visually-hidden">{summary()}</span>
        <For each={props.days}>
          {(day, index) => (
            <button
              type="button"
              class="spend-day"
              classList={{ on: day.day === pointed(), zero: !day.costUsd }}
              tabIndex={index() === tabStop() ? 0 : -1}
              aria-label={`${dayName(day.day)}, ${dollarsAndCents(day.costUsd)}, ${formatTokens(day.tokens)} tokens`}
              onPointerEnter={() => setPointed(day.day)}
              onFocus={() => {
                setReached(day.day);
                setPointed(day.day);
              }}
              onBlur={() => setPointed(null)}
            >
              <span style={{ height: `${(day.costUsd / top()) * 100}%` }} />
            </button>
          )}
        </For>
        <Show when={props.days[shown()]}>
          {(day) => (
            <div
              class="spend-tip"
              classList={{ left: shown() >= props.days.length / 2 }}
              style={{ "--at": `${middle(shown())}%`, "--half": `${50 / props.days.length}%` }}
              aria-hidden="true"
            >
              <b>{dayName(day().day)}</b>
              <span>
                {dollarsAndCents(day().costUsd)} · {formatTokens(day().tokens)} tokens
              </span>
            </div>
          )}
        </Show>
      </div>
      <div class="spend-dates" aria-hidden="true">
        <For each={axisLabels(props.days.map(({ day }) => day))}>
          {({ index, text }) => (
            <span classList={{ last: index === last() && props.days.length > 7 }} style={{ left: `${middle(index)}%` }}>
              {text}
            </span>
          )}
        </For>
      </div>
    </div>
  );
}
