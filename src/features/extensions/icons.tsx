import { createSignal, Show, type Component } from "solid-js";
import { initials, nameOf } from "./extensions";
import type { Instance } from "./running";

const Icon = (props: { path: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path
      d={props.path}
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
);

export const ExtensionsIcon = () => (
  <Icon path="M6.5 3.8a1.6 1.6 0 0 1 3.2 0V5H12a1 1 0 0 1 1 1v2.2h-1a1.6 1.6 0 0 0 0 3.2h1V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2.5z" />
);
export const PaneIcon = () => <Icon path="M2.5 3.5h11v9h-11zM9.5 3.5v9" />;
export const CommandIcon = () => <Icon path="M3 4.5L6 8l-3 3.5M8 12h5" />;
export const MenuIcon = () => <Icon path="M3 4.5h10M3 8h10M3 11.5h6" />;
export const SettingIcon = () => (
  <Icon path="M2.5 5h6M12 5h1.5M2.5 11H4M7.5 11h6M10.2 6.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM5.8 12.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z" />
);
export const PromptIcon = () => (
  <Icon path="M2.5 4.5a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5z" />
);
export const GlobeIcon = () => (
  <Icon path="M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM2.2 8h11.6M8 2c1.7 1.6 2.5 3.6 2.5 6S9.7 12.4 8 14c-1.7-1.6-2.5-3.6-2.5-6S6.3 3.6 8 2z" />
);
export const AccessIcon = () => <Icon path="M8 2l5 2v3.8c0 3-2 5.2-5 6.2-3-1-5-3.2-5-6.2V4z" />;
export const ReloadIcon = () => <Icon path="M13 8a5 5 0 1 1-1.5-3.5L13 6M13 3v3h-3" />;

export const Letters = (props: { name: string }) => (
  <span class="extension-letters" aria-hidden="true">
    {initials(props.name)}
  </span>
);

/** Its own picture, or its first letters. A picture can't run anything. */
export function extensionIcon(instance: Instance): Component {
  const { manifest } = instance.extension;
  return () => {
    const [failed, setFailed] = createSignal(false);
    return (
      <Show when={manifest.icon && !failed()} fallback={<Letters name={nameOf(instance.extension)} />}>
        <img
          class="extension-picture"
          src={`${instance.base}${encodeURI(manifest.icon!)}`}
          alt=""
          onError={() => setFailed(true)}
        />
      </Show>
    );
  };
}
