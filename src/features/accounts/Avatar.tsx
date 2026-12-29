import { claudeAccounts } from "./store";
import { initials, type ClaudeAccount } from "./accounts";
import "./Avatar.css";

const TONES = 4;

export function Avatar(props: { account: ClaudeAccount | undefined; large?: boolean }) {
  const tone = () => claudeAccounts.all().findIndex(({ id }) => id === props.account?.id) % TONES;
  return (
    <span
      class="claude-avatar"
      classList={{ large: props.large, none: !props.account?.email }}
      data-tone={tone()}
      aria-hidden="true"
    >
      {props.account?.email ? initials(props.account, claudeAccounts.all()) : ""}
      {!props.account?.email && (
        <svg viewBox="0 0 16 16">
          <path d="M8 8a2.75 2.75 0 1 0 0-5.5A2.75 2.75 0 0 0 8 8zM3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5" />
        </svg>
      )}
    </span>
  );
}
