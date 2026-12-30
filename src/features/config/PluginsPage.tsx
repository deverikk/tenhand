import { createEffect, createMemo, createSignal, For, on, onMount, Show } from "solid-js";
import { askConfirm } from "../../ui/confirm";
import { Switch } from "../../ui/SettingRow";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { projectFor, projectTone, type MenuAction } from "../session";
import { configProject } from "./configProject";
import { MoreMenu } from "./Editing";
import { CheckIcon, SearchIcon } from "./icons";
import { keepFresh } from "./pageHelpers";
import { PluginDialog } from "./PluginDialog";
import {
  initials,
  nameOf,
  partsText,
  removeText,
  search,
  sourceOf,
  whoseText,
  type Installed,
  type Offered,
} from "./plugins";
import { pluginStore as store, type Fresh } from "./pluginStore";
import { SourcesDialog } from "./SourcesDialog";
import "./Config.css";

const PAGE = 40;

const Tile = (props: { name: string }) => (
  <span class="project-tile" data-tone={projectTone(props.name)} aria-hidden="true">
    {initials(props.name)}
  </span>
);

export function PluginsPage() {
  keepFresh(store.refresh);
  onMount(() => void store.checkStale());
  const [looking, setLooking] = createSignal("");
  const [limit, setLimit] = createSignal(PAGE);
  const [failed, setFailed] = createSignal("");
  const [sources, setSources] = createSignal(false);
  const [dialog, setDialog] = createSignal<{
    plugin: Offered | Installed;
    which: "offered" | "installed" | "update";
  } | null>(null);
  const project = () => projectFor(configProject.folder()).name;
  const installed = createMemo(() => search(store.installed(), looking()));
  const offered = createMemo(() => search(store.offered(), looking()));
  createEffect(on(looking, () => setLimit(PAGE)));

  const attempt = async (work: () => Promise<unknown>) => {
    setFailed("");
    try {
      await work();
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const remove = async (plugin: Installed) => {
    const sure = await askConfirm({
      title: `Remove ${nameOf(plugin.id)}?`,
      body: removeText(plugin, project()),
      action: "Remove",
    });
    if (sure) await attempt(() => store.remove(plugin));
  };
  const actions = (plugin: Installed): MenuAction[] => [
    { label: "Look inside", run: () => setDialog({ plugin, which: "installed" }) },
    { label: "Remove…", danger: true, run: () => void remove(plugin) },
  ];
  const sourcesText = () => {
    const count = store.sources().length;
    return `${count} ${count === 1 ? "source" : "sources"}`;
  };
  const freshTitle = ({ what, id }: Fresh) =>
    `${nameOf(id)} is ${what === "added" ? "ready to use" : what === "removed" ? "removed" : "up to date"}`;
  const freshBody = ({ what, scope, moved }: Fresh) => {
    if (what === "removed") return "Sessions that are open keep it until they end.";
    const from = moved ? "It changed after you looked, so look inside again. " : "";
    const others = what === "added" && scope === "project" ? " Others get it once you commit." : "";
    return `${from}Claude can use it in new sessions.${others}`;
  };

  return (
    <div class="config-page">
      <section class="config-detail" aria-label="Plugins">
        <header>
          <span class="config-title">
            <b>Plugins</b>
            <span>Bundles of skills, subagents, hooks and connectors</span>
          </span>
          <button type="button" class="strip-button" onClick={() => setSources(true)}>
            Add a source…
          </button>
        </header>
        <div class="config-strips">
          <Show when={store.fresh()}>
            {(fresh) => (
              <Strip
                icon={<CheckIcon />}
                title={freshTitle(fresh())}
                body={freshBody(fresh())}
                onDismiss={store.clearFresh}
              >
                <Show when={fresh().what !== "updated"}>
                  <button
                    type="button"
                    class="strip-button"
                    disabled={store.working() !== null}
                    onClick={() => {
                      const { what, id, scope } = fresh();
                      void attempt(() => (what === "added" ? store.remove({ id, scope }) : store.add(id, scope, null)));
                    }}
                  >
                    Undo
                  </button>
                </Show>
              </Strip>
            )}
          </Show>
          <Show when={failed()}>
            <Strip failed title="That didn't work" body={failed()} onDismiss={() => setFailed("")} />
          </Show>
          <For each={Object.keys(store.unreachable())}>
            {(name) => (
              <Strip failed title={`Can't reach ${name}`} body="What you have still works.">
                <button
                  type="button"
                  class="strip-button"
                  disabled={store.working() !== null}
                  onClick={() => void store.check([name])}
                >
                  Try again
                </button>
              </Strip>
            )}
          </For>
          <Show when={store.error()}>
            {(error) => (
              <Strip failed title="Couldn't read the plugins" body={error()}>
                <button type="button" class="strip-button" onClick={() => void store.refresh()}>
                  Try again
                </button>
              </Strip>
            )}
          </Show>
        </div>
        <div class="config-body config-permissions">
          <div class="config-test">
            <SearchIcon />
            <input
              type="search"
              class="config-input"
              aria-label="Search plugins"
              placeholder="Search plugins"
              spellcheck={false}
              value={looking()}
              onInput={(e) => setLooking(e.currentTarget.value)}
            />
          </div>
          <section class="config-rule-list config-plugins" aria-label="Installed">
            <h3>
              Installed
              <span class="config-hint">{installed().length || ""}</span>
            </h3>
            <Show
              when={installed().length}
              fallback={
                <p class="config-hint">{looking() ? "None match" : store.loaded() ? "Nothing yet" : "Reading…"}</p>
              }
            >
              <ul>
                <For each={installed()}>
                  {(plugin) => {
                    const name = nameOf(plugin.id);
                    return (
                      <li classList={{ off: !plugin.enabled }}>
                        <Tile name={name} />
                        <span class="config-rule-text">
                          <b>{name}</b>
                          <span class="config-hint">
                            {plugin.missing
                              ? "Its files are gone. Remove it, then add it again"
                              : `${whoseText(plugin.scope, project())} · ${sourceOf(plugin.id)}`}
                          </span>
                        </span>
                        <Show when={!plugin.missing}>
                          <span class="config-hint config-plugin-parts">{partsText(plugin.parts)}</span>
                        </Show>
                        <Show when={store.newer(plugin)}>
                          <button
                            type="button"
                            class="strip-button"
                            aria-label={`Update ${name}`}
                            onClick={() => setDialog({ plugin, which: "update" })}
                          >
                            Update…
                          </button>
                        </Show>
                        <Show when={store.working() !== plugin.id} fallback={<Spinner />}>
                          <Switch
                            label={`${name} on`}
                            checked={plugin.enabled}
                            onChange={(on) => void attempt(() => store.turn(plugin, on))}
                          />
                        </Show>
                        <MoreMenu label={name} actions={actions(plugin)} />
                      </li>
                    );
                  }}
                </For>
              </ul>
            </Show>
          </section>
          <section class="config-rule-list config-plugins" aria-label="From your marketplaces">
            <h3>
              From your marketplaces
              <span class="config-hint">{sourcesText()}</span>
              <button type="button" class="strip-button" onClick={() => setSources(true)}>
                Sources…
              </button>
            </h3>
            <Show
              when={offered().length}
              fallback={
                <p class="config-hint">
                  {looking()
                    ? "None match"
                    : store.sources().length
                      ? "You have all of them"
                      : "Add a source to see its plugins"}
                </p>
              }
            >
              <ul>
                <For each={offered().slice(0, limit())}>
                  {(plugin) => {
                    const name = nameOf(plugin.id);
                    return (
                      <li>
                        <Tile name={name} />
                        <span class="config-rule-text">
                          <b>{name}</b>
                          <span class="config-hint config-plugin-about">{plugin.about || sourceOf(plugin.id)}</span>
                        </span>
                        <Show when={plugin.parts}>
                          {(parts) => <span class="config-hint config-plugin-parts">{partsText(parts())}</span>}
                        </Show>
                        <Show
                          when={!plugin.byCommand}
                          fallback={
                            <span
                              class="config-hint"
                              data-tip="It's installed by running a command, so add it in a terminal"
                            >
                              Only in a terminal
                            </span>
                          }
                        >
                          <button
                            type="button"
                            class="strip-button quiet"
                            aria-label={`Look inside ${name}`}
                            onClick={() => setDialog({ plugin, which: "offered" })}
                          >
                            Look inside
                          </button>
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
              <Show when={offered().length > limit()}>
                <button
                  type="button"
                  class="strip-button quiet config-more"
                  onClick={() => setLimit((now) => now + PAGE)}
                >
                  Show more of the {offered().length}
                </button>
              </Show>
            </Show>
          </section>
        </div>
      </section>
      <Show when={dialog()} keyed>
        {(open) => <PluginDialog plugin={open.plugin} which={open.which} onClose={() => setDialog(null)} />}
      </Show>
      <Show when={sources()}>
        <SourcesDialog onClose={() => setSources(false)} />
      </Show>
    </div>
  );
}
