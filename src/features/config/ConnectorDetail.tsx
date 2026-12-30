import { createEffect, createSignal, For, Match, on, Show, Switch } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { SelectMenu } from "../../ui/SelectMenu";
import { Switch as Toggle } from "../../ui/SettingRow";
import { Spinner } from "../../ui/Spinner";
import { projectFor } from "../session";
import { configProject } from "./configProject";
import {
  connectorPlace,
  isAddress,
  mainLine,
  roomText,
  ruleLabel,
  ruleOf,
  RULES,
  toolAbout,
  toolCount,
  type Connector,
  type Rule,
} from "./connectors";
import { connectorStore as store } from "./connectorStore";
import { MoreMenu } from "./Editing";
import { CheckIcon } from "./icons";

const FEW = 6;

export function ConnectorDetail(props: {
  connector: Connector;
  attempt(work: () => Promise<unknown>): Promise<void>;
  onEdit(): void;
}) {
  const project = () => projectFor(configProject.folder()).name;
  const name = () => props.connector.name;
  const kept = () => props.connector.kept;
  const state = () => props.connector.state;
  const phase = () => props.connector.phase;
  const tools = () => (phase() === "on" ? (state()?.tools ?? []) : []);
  const [all, setAll] = createSignal(false);
  createEffect(on(name, () => setAll(false), { defer: true }));
  const shown = () => (all() ? tools() : tools().slice(0, FEW));
  const common = () => {
    const found = new Set(tools().map(({ id }) => ruleOf(store.rules(), id).rule));
    return found.size === 1 ? [...found][0] : null;
  };
  const setRule = (ids: string[], rule: Rule | "none") => void props.attempt(() => store.setRule(ids, rule));
  const loadWhenNeeded = (whenNeeded: boolean) =>
    void props.attempt(() => {
      const { name, scope, config } = kept()!;
      return store.save({ name, scope, config: { ...config, alwaysLoad: !whenNeeded }, before: kept()! });
    });
  const remove = async () => {
    const found = kept()!;
    const everyone = found.scope === "project";
    const sure = await askConfirm({
      title: `Remove ${props.connector.label}?`,
      body: everyone
        ? "It's taken out of the project's file, so everyone else loses it too once they get the change."
        : "Its address or command, keys and sign-in are deleted from this computer. This can't be undone.",
      action: "Remove",
      danger: true,
    });
    if (sure) await props.attempt(() => store.remove(found));
  };
  const seconds = () => ((state()?.tookMs ?? 0) / 1000).toFixed(1);

  return (
    <section class="config-detail" aria-label={props.connector.label}>
      <header>
        <span class="config-title">
          <b>{props.connector.label}</b>
          <span>{connectorPlace(props.connector, project())}</span>
        </span>
        <Show when={["on", "failed", "signIn"].includes(phase())}>
          <button type="button" class="strip-button" onClick={() => void props.attempt(() => store.test(name()))}>
            Test
          </button>
        </Show>
        <Show when={kept()}>
          <MoreMenu
            label={props.connector.label}
            actions={[
              { label: "Edit…", run: props.onEdit },
              { label: "Remove…", danger: true, run: () => void remove() },
            ]}
          />
        </Show>
        <Show when={phase() !== "waiting"}>
          <Toggle
            label={`${props.connector.label} on in ${project()}`}
            checked={phase() !== "off" && phase() !== "skipped"}
            onChange={(on) => void props.attempt(() => store.turn(props.connector, on))}
          />
        </Show>
      </header>
      <div class="config-body">
        <div class="config-panel">
          <div class="config-line" role="status">
            <Switch>
              <Match when={phase() === "waiting"}>
                <span>
                  Waiting for your yes
                  <span class="config-hint">It came with the project, so check what it is before you use it.</span>
                </span>
                <button
                  type="button"
                  class="strip-button primary"
                  onClick={() => void props.attempt(() => store.allow([name()]))}
                >
                  Use it
                </button>
              </Match>
              <Match when={phase() === "signIn"}>
                <span>
                  Not signed in
                  <span class="config-hint">Opens the service's own page, so Tenhand never sees your password.</span>
                </span>
                <button
                  type="button"
                  class="strip-button primary"
                  onClick={() => void props.attempt(() => store.signIn(name()))}
                >
                  Sign in
                </button>
              </Match>
              <Match when={phase() === "signing"}>
                <span>
                  Finish in your browser
                  <span class="config-hint">It goes on by itself when you're done.</span>
                </span>
                <Spinner />
                <button
                  type="button"
                  class="strip-button quiet"
                  disabled={!store.signing()?.link}
                  onClick={() => void props.attempt(() => navigator.clipboard.writeText(store.signing()!.link))}
                >
                  Copy the link
                </button>
                <button type="button" class="strip-button" onClick={() => void store.cancelSignIn()}>
                  Cancel
                </button>
              </Match>
              <Match when={phase() === "looking"}>
                <span>
                  Connecting
                  <span class="config-hint">Starts it and asks for its tools</span>
                </span>
                <Spinner />
              </Match>
              <Match when={phase() === "on"}>
                <span>
                  Connected
                  <Show when={state()?.tookMs !== undefined}>
                    <span class="config-hint">Answered in {seconds()} s</span>
                  </Show>
                </span>
                <CheckIcon />
              </Match>
              <Match when={phase() === "failed"}>
                <span>
                  {state()?.address ? "Didn't answer" : "Didn't start"}
                  <span class="config-hint">{state()?.error}</span>
                </span>
                <span class="config-tone bad" aria-hidden="true" />
              </Match>
              <Match when={phase() === "off"}>
                <span>
                  Off in {project()}
                  <span class="config-hint">Its settings are kept, and other projects aren't affected.</span>
                </span>
              </Match>
              <Match when={phase() === "skipped"}>
                <span>
                  Claude Code skips it
                  <span class="config-hint">
                    It's turned off in a settings file, or something is missing from how it's set up.
                  </span>
                </span>
              </Match>
            </Switch>
          </div>
          <Show when={kept()?.config ?? (state()?.address ? { url: state()!.address } : null)}>
            {(config) => (
              <div class="config-line">
                <span>
                  {isAddress(config()) ? "Address" : "Command"}
                  <span class="config-hint config-mono">{mainLine(config())}</span>
                </span>
                <Show when={kept()}>
                  <button type="button" class="strip-button" onClick={() => props.onEdit()}>
                    Edit
                  </button>
                </Show>
              </div>
            )}
          </Show>
          <Show when={phase() === "on" && state()}>
            {(found) => (
              <div class="config-line">
                <span>
                  Room it takes
                  <span class="config-hint">{roomText(found())}</span>
                </span>
                <Show when={kept() && (found().tokens > 0 || found().allTokens > 0)}>
                  <button type="button" class="strip-button" onClick={() => loadWhenNeeded(found().tokens > 0)}>
                    {found().tokens > 0 ? "Load tools when needed" : "Always load them"}
                  </button>
                </Show>
              </div>
            )}
          </Show>
        </div>
        <Show when={tools().length}>
          <div class="config-rules">
            <div>
              <h3>{toolCount(tools().length)}</h3>
              <SelectMenu
                below
                label="What Claude may do with all of them"
                value={common() ?? ""}
                text={common() ? ruleLabel(common()!) : "Mixed"}
                options={RULES}
                onSelect={(rule) =>
                  setRule(
                    tools().map(({ id }) => id),
                    rule,
                  )
                }
              />
            </div>
            <For each={shown()}>
              {(tool) => {
                const rule = () => ruleOf(store.rules(), tool.id);
                return (
                  <div>
                    <span class="config-mono">{tool.name}</span>
                    <span class="config-hint" data-tip={tool.description}>
                      {toolAbout(tool)}
                    </span>
                    <Show
                      when={!rule().wide}
                      fallback={
                        <span class="config-hint" data-tip="A rule for the whole connector says so">
                          {ruleLabel(rule().rule)}
                        </span>
                      }
                    >
                      <SelectMenu
                        below
                        label={tool.name}
                        value={rule().rule}
                        text={ruleLabel(rule().rule)}
                        options={RULES}
                        onSelect={(next) => setRule([tool.id], next)}
                      />
                    </Show>
                  </div>
                );
              }}
            </For>
            <Show when={tools().length > FEW}>
              <div>
                <span class="config-fact">{all() ? "" : `${tools().length - FEW} more`}</span>
                <button type="button" class="strip-button quiet" onClick={() => setAll(!all())}>
                  {all() ? "Show fewer" : "Show all"}
                </button>
              </div>
            </Show>
          </div>
        </Show>
      </div>
      <footer class="config-foot">
        <span>
          {phase() === "waiting"
            ? "Nothing of it starts until you say yes."
            : "Changes count from a session's next message."}
        </span>
      </footer>
    </section>
  );
}
