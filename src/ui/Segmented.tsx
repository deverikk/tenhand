import { For } from "solid-js";
import "./Segmented.css";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange(value: T): void;
}) {
  let group!: HTMLDivElement;

  const onKeyDown = (e: KeyboardEvent) => {
    const step = STEP[e.key];
    if (!step) return;
    e.preventDefault();
    const index = props.options.findIndex((option) => option.value === props.value);
    const next = (index + step + props.options.length) % props.options.length;
    props.onChange(props.options[next].value);
    group.querySelectorAll("button")[next]?.focus();
  };

  return (
    <div class="segmented" role="radiogroup" aria-label={props.label} ref={group} onKeyDown={onKeyDown}>
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            aria-checked={option.value === props.value}
            tabIndex={option.value === props.value ? 0 : -1}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  );
}
