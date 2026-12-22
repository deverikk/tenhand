import { createUniqueId, For, Show } from "solid-js";

/** Whether something is for the project or for all of them. */
export function PlacePick(props: {
  project: string;
  everywhere: boolean;
  everywhereFirst?: boolean;
  details?: { everywhere: string; project: string };
  onChange(everywhere: boolean): void;
}) {
  const group = createUniqueId();
  const places = () => {
    const both = [
      { name: props.project, everywhere: false, detail: props.details?.project },
      { name: "Every project", everywhere: true, detail: props.details?.everywhere },
    ];
    return props.everywhereFirst ? both.reverse() : both;
  };
  return (
    <div class="config-field" role="radiogroup" aria-label="For">
      <span class="config-label">For</span>
      <div class="config-pair close">
        <For each={places()}>
          {(place) => (
            <label class="config-pick">
              <input
                type="radio"
                name={group}
                checked={props.everywhere === place.everywhere}
                onChange={() => props.onChange(place.everywhere)}
              />
              <span>
                {place.name}
                <Show when={place.detail}>
                  <span class="config-hint">{place.detail}</span>
                </Show>
              </span>
            </label>
          )}
        </For>
      </div>
    </div>
  );
}
