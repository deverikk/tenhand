import { createSignal, Match, Show, Switch } from "solid-js";
import { Strip } from "../../ui/Strip";
import { Switch as Toggle } from "../../ui/SettingRow";
import { adding } from "./adding";
import {
  aboutAgent,
  AGENT_STARTS,
  beatenBy,
  BUILT_IN,
  ruleName,
  type Agent,
  type AgentStart,
  type BuiltIn,
} from "./agents";
import { AgentEditor } from "./AgentEditor";
import { agentStore as store } from "./agentStore";
import { ConfigList, type ListRow } from "./ConfigList";
import { drafts } from "./drafts";
import { BoltIcon, LinkIcon, PersonIcon } from "./icons";
import { NewAgent } from "./NewAgent";
import { keepFresh } from "./pageHelpers";
import "./Config.css";

export function AgentsPage() {
  keepFresh(store.refresh);
  const [starting, setStarting] = createSignal<AgentStart | "described" | null>(null);
  const rowOf = (agent: Agent): ListRow => {
    const off = store.isOff(ruleName(agent));
    return {
      key: agent.path,
      icon: PersonIcon,
      label: agent.name,
      about: aboutAgent(agent, off, store.listed()),
      unused: off || !!beatenBy(agent, store.listed()),
      unsaved: !!drafts.get(agent.path),
      note: store.note(agent.path),
    };
  };
  const builtIn = (): ListRow[] =>
    BUILT_IN.map(({ name, about }) => ({
      key: name,
      icon: PersonIcon,
      label: name,
      about: store.isOff(name) ? "Off" : about,
      unused: store.isOff(name),
    }));

  return (
    <div class="config-page">
      <ConfigList
        title="Subagents"
        add="Add a subagent"
        actions={[
          { label: "Describe the job…", icon: <BoltIcon />, run: () => setStarting("described") },
          ...AGENT_STARTS.map((start) => ({
            label: start.label,
            icon: <PersonIcon />,
            run: () => setStarting(start),
          })),
          {
            label: "From a link or file…",
            icon: <LinkIcon />,
            run: () => adding.set({ kind: "link", want: "agent" }),
          },
        ]}
        groups={[
          ...store.groups().map(({ title, agents }) => ({ title, rows: agents.map(rowOf) })),
          { title: "Built in", rows: builtIn() },
        ]}
        current={store.builtIn()?.name ?? store.current()?.path}
        onSelect={store.select}
      />
      <Switch>
        <Match when={store.error()}>
          {(error) => (
            <section class="config-detail empty">
              <Strip failed title="Couldn't read the subagents" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            </section>
          )}
        </Match>
        <Match when={store.builtIn()}>{(agent) => <BuiltInAgent agent={agent()} />}</Match>
        <Match when={store.current()}>{(agent) => <AgentEditor agent={agent()} />}</Match>
      </Switch>
      <Show when={starting()}>{(start) => <NewAgent start={start()} onClose={() => setStarting(null)} />}</Show>
    </div>
  );
}

function BuiltInAgent(props: { agent: BuiltIn }) {
  const [error, setError] = createSignal("");
  const turn = async (on: boolean) => {
    setError("");
    try {
      await store.setOff(props.agent.name, !on);
    } catch (reason) {
      setError(String(reason));
    }
  };
  return (
    <section class="config-detail" aria-label={props.agent.name}>
      <header>
        <span class="config-title">
          <b>{props.agent.name}</b>
          <span>Comes with Claude Code</span>
        </span>
        <Toggle
          label={`${props.agent.name} on`}
          checked={!store.isOff(props.agent.name)}
          onChange={(on) => void turn(on)}
        />
      </header>
      <div class="config-body">
        <Show when={error()}>
          {(message) => <Strip failed title="That didn't work" body={message()} onDismiss={() => setError("")} />}
        </Show>
        <dl class="config-source">
          <dt>When it's used</dt>
          <dd>{props.agent.when}</dd>
          <dt>What it may do</dt>
          <dd>{props.agent.tools}</dd>
        </dl>
        <p class="config-note">
          It can't be changed. Turned off, Claude does that work itself. One of yours with the same name is used
          instead.
        </p>
      </div>
    </section>
  );
}
