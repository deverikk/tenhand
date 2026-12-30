import { createSignal, For, onCleanup, onMount, Show, type Component, type JSX } from "solid-js";
import { matchesKeybinding } from "../../core";
import { Spinner } from "../../ui/Spinner";
import { Keys } from "./Keys";
import { bindingOf, PRACTICE, type TourHint, type TourStepId } from "./tour";
import "./TourDemos.css";

// Every element is styled as it looks at the end, and animations only say where it comes from.
// Without motion each scene is then simply its last frame.
const at = (ms: number) => `--at:${ms}ms`;

const Check = (props: { at?: number }) => (
  <svg class="td-check" viewBox="0 0 16 16" aria-hidden="true">
    <path class="td-draw" style={at(props.at ?? 0)} pathLength="1" d="m3.5 8.5 3 3 6-7" />
  </svg>
);

const Lines = (props: { at: number; widths: number[] }) => (
  <For each={props.widths}>
    {(width, i) => <span class="td-line" style={`width:${width}%;${at(props.at + i() * 160)}`} />}
  </For>
);

const Swap = (props: { at: number; from: JSX.Element; to: JSX.Element }) => (
  <span class="td-swap">
    <span class="td-leave" style={at(props.at)}>
      {props.from}
    </span>
    <span class="td-rise" style={at(props.at + 80)}>
      {props.to}
    </span>
  </span>
);

const Dot = (props: { at: number }) => <span class="td-dot" style={at(props.at)} />;

const Agents = () => (
  <div class="td td-agents">
    <div class="td-panel td-sessions">
      <div class="td-row td-rise" style={at(100)}>
        <Swap at={2100} from={<Spinner />} to={<Check at={2180} />} />
        Fix the login test
      </div>
      <div class="td-row td-rise on" style={at(140)}>
        <Spinner />
        Add dark mode
      </div>
      <div class="td-row td-rise" style={at(180)}>
        <Swap at={3000} from={<Spinner />} to={<Dot at={3080} />} />
        Update packages
      </div>
    </div>
    <div class="td-panel td-chat td-rise" style={at(300)}>
      <b>Add dark mode</b>
      <Lines at={600} widths={[88, 70, 80, 45]} />
    </div>
    <div class="td-panel td-chat td-dock" style={at(1200)}>
      <b>Fix the login test</b>
      <Lines at={1500} widths={[80, 92, 55]} />
    </div>
  </div>
);

const Message = () => (
  <div class="td td-message">
    <div class="td-bubble td-rise" style={at(1500)}>
      Fix the login test in <span class="td-chip">login.test.ts</span>
    </div>
    <div class="td-reply">
      <Lines at={1800} widths={[62, 74]} />
    </div>
    <div class="td-bubble td-rise" style={at(2900)}>
      Also cover a wrong password
    </div>
    <div class="td-note td-fade" style={at(3300)}>
      <Check at={3300} />
      Claude read it while working
    </div>
    <div class="td-panel td-box">
      <span class="td-typing">
        <span class="td-typed" style={at(200)}>
          Fix the login test in @login.test.ts
        </span>
        <span class="td-placeholder td-fade" style={at(1550)}>
          Add something for Claude
        </span>
      </span>
      <span class="td-send td-press" style={at(1350)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 12.5v-9M4.5 7 8 3.5 11.5 7" />
        </svg>
      </span>
    </div>
  </div>
);

function onShortcut(hint: Pick<TourHint, "command" | "keys">, run: () => void) {
  const onKey = (e: KeyboardEvent) => {
    const binding = bindingOf(hint);
    if (!binding || !matchesKeybinding(binding, e)) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  onMount(() => addEventListener("keydown", onKey, true));
  onCleanup(() => removeEventListener("keydown", onKey, true));
}

function NeedsYou() {
  const [answer, setAnswer] = createSignal<"approved" | "denied">();
  onShortcut({ command: "session.current.approve", keys: "Alt+A" }, () => setAnswer("approved"));
  onShortcut({ command: "session.current.deny", keys: "Alt+D" }, () => setAnswer("denied"));
  return (
    <div class="td td-needs">
      <div class="td-ask" classList={{ answered: !!answer() }}>
        <span class="td-ask-dot" />
        <div class="td-ask-text">
          <b>Run npm install?</b>
          <code>npm install zod</code>
        </div>
        <div class="td-ask-foot" role="status">
          <Show
            when={answer()}
            fallback={
              <>
                <button type="button" class="td-button" onClick={() => setAnswer("denied")}>
                  Deny
                </button>
                <button type="button" class="td-button primary" onClick={() => setAnswer("approved")}>
                  Approve
                </button>
              </>
            }
          >
            <span class="td-answer">
              {answer() === "approved" ? (
                <>
                  <Check />
                  Approved. Claude goes on
                </>
              ) : (
                "Denied. Claude looks for another way"
              )}
            </span>
          </Show>
        </div>
      </div>
    </div>
  );
}

const Worktrees = () => (
  <div class="td td-worktrees">
    <svg viewBox="0 0 520 230" aria-hidden="true">
      <path class="td-draw" style={at(100)} pathLength="1" d="M20 115H500" />
      <path
        class="td-draw slow"
        style={at(500)}
        pathLength="1"
        d="M90 115C120 115 120 45 150 45H350C380 45 380 115 410 115"
      />
      <path class="td-draw slow" style={at(800)} pathLength="1" d="M150 115C180 115 180 185 210 185H470" />
      <For
        each={[
          [50, 115, 200],
          [190, 45, 1000],
          [250, 45, 1200],
          [310, 45, 1400],
          [410, 115, 1900],
          [260, 185, 1300],
          [330, 185, 1500],
          [400, 185, 1700],
        ]}
      >
        {([x, y, ms]) => <circle class="td-node" style={at(ms)} cx={x} cy={y} r="5" />}
      </For>
    </svg>
    <span class="td-branch td-rise" style={`left:20px;top:128px;${at(200)}`}>
      main
    </span>
    <span class="td-branch td-rise" style={`left:176px;top:8px;${at(900)}`}>
      <Spinner />
      add-dark-mode
    </span>
    <span class="td-branch td-rise" style={`left:246px;top:198px;${at(1200)}`}>
      <Spinner />
      fix-login-test
    </span>
    <span class="td-branch td-rise done" style={`left:396px;top:80px;${at(2100)}`}>
      <Check at={2200} />
      Merged
    </span>
  </div>
);

const Beside = () => (
  <div class="td td-beside">
    <div class="td-panel td-chat">
      <b>Add dark mode</b>
      <Lines at={200} widths={[88, 72, 80, 50]} />
      <div class="td-bubble td-rise" style={at(3000)}>
        Make <span class="td-chip">button</span> rounder
      </div>
    </div>
    <div class="td-panel td-preview td-dock" style={at(700)}>
      <span class="td-tab">Preview</span>
      <div class="td-page">
        <span class="td-line" style={`width:60%;${at(1000)}`} />
        <span class="td-line" style={`width:80%;${at(1100)}`} />
        <span class="td-part">
          Sign in
          <span class="td-outline" style={at(2300)} />
        </span>
      </div>
    </div>
    <div class="td-panel td-terminal td-raise" style={at(1400)}>
      <span class="td-tab">Terminal</span>
      <code class="td-fade" style={at(1700)}>
        npm run dev
      </code>
      <code class="td-fade" style={at(2000)}>
        ready on localhost:5173
      </code>
    </div>
  </div>
);

const Review = () => (
  <div class="td td-review">
    <div class="td-panel td-diff">
      <span class="td-tab">src/login.ts</span>
      <code>
        <i>11</i>function signIn(user) {"{"}
      </code>
      <code class="removed td-rise" style={at(200)}>
        <i>12</i>
        {"  "}return user.password === input;
      </code>
      <code class="added td-rise" style={at(320)}>
        <i>12</i>
        <Swap at={2700} from="  return user.hash === hash(input);" to="  return verify(user.hash, input);" />
      </code>
      <div class="td-comment td-raise" style={at(1000)}>
        <span>Use verify() here</span>
        <Swap
          at={2700}
          from={
            <span class="td-button primary td-press" style={at(2200)}>
              Send 1 comment
            </span>
          }
          to={
            <span class="td-answer">
              <Check at={2800} />
              Addressed
            </span>
          }
        />
      </div>
      <code>
        <i>13</i>
        {"}"}
      </code>
    </div>
  </div>
);

const Board = () => (
  <div class="td td-board">
    <For each={["Backlog", "Running", "Needs you", "Review", "Done"]}>
      {(name) => (
        <div class="td-column">
          <b>{name}</b>
        </div>
      )}
    </For>
    <div class="td-card td-rise" style={`--col:0;--row:1;${at(140)}`}>
      Search sessions
    </div>
    <div class="td-card td-rise" style={`--col:1;--row:1;${at(180)}`}>
      Update packages
      <span class="td-card-foot">
        <Spinner />
        Working
      </span>
    </div>
    <div class="td-card td-rise" style={`--col:4;--row:0;${at(220)}`}>
      Fix the login test
    </div>
    <div class="td-card td-travel" style="--col:3;--row:0">
      Add dark mode
      <span class="td-card-foot">
        <Swap
          at={3100}
          from={
            <>
              <Spinner />
              Working
            </>
          }
          to={
            <>
              <Check at={3200} />
              Passed
            </>
          }
        />
      </span>
    </div>
  </div>
);

const Looking = () => (
  <>
    <Spinner />
    Looking for work
  </>
);

const Loops = () => (
  <div class="td td-loops">
    <div class="td-panel td-loop td-rise" style={at(100)}>
      <div class="td-loop-head">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 0 1-9.7 3.5M2.5 8a5.5 5.5 0 0 1 9.7-3.5M12.6 1.9v2.8H9.8M3.4 14.1v-2.8h2.8" />
        </svg>
        <b>Triage new issues</b>
        <span>Every 10 min</span>
      </div>
      <div class="td-row td-rise" style={at(300)}>
        <time>9:00</time>
        <Swap at={900} from={<Looking />} to="Found nothing" />
      </div>
      <div class="td-row td-rise" style={at(1200)}>
        <time>9:10</time>
        <Swap at={1800} from={<Looking />} to="Found nothing" />
      </div>
      <div class="td-row td-rise found" style={at(2100)}>
        <time>9:20</time>
        <Swap
          at={2700}
          from={<Looking />}
          to={
            <>
              <Check at={2780} />
              Found a new issue
            </>
          }
        />
      </div>
    </div>
    <div class="td-panel td-chat td-dock" style={at(2900)}>
      <b>Label issue #42</b>
      <Lines at={3100} widths={[86, 70, 48]} />
    </div>
  </div>
);

const Github = () => (
  <div class="td td-github">
    <div class="td-panel td-pull td-rise" style={at(100)}>
      <div class="td-pull-head">
        <b>Add dark mode</b>
        <span class="td-open">Open</span>
      </div>
      <div class="td-row">
        <Swap at={700} from={<Spinner />} to={<Check at={780} />} />
        build
      </div>
      <div class="td-row">
        <Swap at={1000} from={<Spinner />} to={<Check at={1080} />} />
        lint
      </div>
      <div class="td-row">
        <span class="td-swap">
          <span class="td-leave" style={at(1400)}>
            <Spinner />
          </span>
          <span class="td-between" style={at(1400)}>
            <svg class="td-cross" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.5 4.5 7 7m0-7-7 7" />
            </svg>
          </span>
          <span class="td-rise" style={at(3400)}>
            <Check at={3400} />
          </span>
        </span>
        test
        <span class="td-fixing">
          <span class="td-between" style={at(1900)}>
            <Spinner />
            Claude is fixing it
          </span>
          <span class="td-fade" style={at(3500)}>
            Fixed by Claude
          </span>
        </span>
      </div>
      <div class="td-pull-foot">
        <span class="td-button primary td-ready" style={at(3700)}>
          Merge
        </span>
      </div>
    </div>
  </div>
);

const PARTS = [
  ["Instructions", "M4 2.5h5l3 3v8H4zM9 2.5v3h3"],
  ["Skills", "M9 2 3.5 9H8l-1 5 5.5-7H8z"],
  ["Subagents", "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3.5 13.5a4.5 4.5 0 0 1 9 0"],
  ["Hooks", "M10.5 2.5v6.7a3.3 3.3 0 1 1-6.6 0V7.5l2 2M9 2.5h3"],
  ["Connectors", "M6 2.5V6M10 2.5V6M4 6h8v1.5a4 4 0 0 1-8 0zM8 11.5V14"],
  ["Permissions", "m8 2 5 2v3.8c0 3-2 5.2-5 6.2-3-1-5-3.2-5-6.2V4z"],
];

const Yours = () => (
  <div class="td td-yours">
    <For each={PARTS}>
      {([name, icon], i) => (
        <div class="td-panel td-part-tile td-rise" style={at(100 + i() * 40)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={icon} />
          </svg>
          {name}
        </div>
      )}
    </For>
    <div class="td-panel td-uses td-raise" style={at(800)}>
      <div class="td-row td-fade" style={at(1100)}>
        <Check at={1100} />
        Read your instructions
      </div>
      <div class="td-row td-fade" style={at(1600)}>
        <Check at={1600} />
        Used the skill release-notes
      </div>
    </div>
  </div>
);

function Shortcuts() {
  const [tried, setTried] = createSignal<string[]>([]);
  const shown = () => PRACTICE.filter(bindingOf);
  for (const { command } of PRACTICE) {
    onShortcut({ command }, () => setTried((all) => [...new Set([...all, command])]));
  }
  return (
    <div class="td td-shortcuts" role="status">
      <For each={shown()}>
        {({ command, text }, i) => (
          <div
            class="td-panel td-shortcut td-rise"
            classList={{ tried: tried().includes(command) }}
            style={at(100 + i() * 40)}
          >
            <Keys binding={bindingOf({ command })!} />
            <span>{text}</span>
            <Show when={tried().includes(command)} fallback={<span class="td-untried" />}>
              <Check />
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}

export const demos: Record<TourStepId, Component> = {
  agents: Agents,
  message: Message,
  needsYou: NeedsYou,
  worktrees: Worktrees,
  beside: Beside,
  review: Review,
  board: Board,
  loops: Loops,
  github: Github,
  yours: Yours,
  keys: Shortcuts,
};
