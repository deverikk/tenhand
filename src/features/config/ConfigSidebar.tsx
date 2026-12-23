import { For, Show, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { currentProject, projectFor, ProjectTile } from "../session";
import { agentStore } from "./agentStore";
import { configView, type ConfigView } from "./configView";
import { connectorStore } from "./connectorStore";
import { hookStore } from "./hookStore";
import { BoltIcon, BookIcon, BoxIcon, CheckIcon, HookIcon, PersonIcon, PlugIcon, ShieldIcon } from "./icons";
import { instructionStore } from "./instructionStore";
import { watching } from "./news";
import { permissionStore } from "./permissionStore";
import { pluginStore } from "./pluginStore";
import { skillStore } from "./skillStore";
import "./Config.css";

export function ConfigSidebar() {
  const project = () => projectFor(currentProject.folder());
  const items: { view: ConfigView; label: string; icon: Component; count(): number; needsYou?(): number }[] = [
    {
      view: "instructions",
      label: "Instructions",
      icon: BookIcon,
      count: () => instructionStore.groups().reduce((sum, { rows }) => sum + rows.length, 0),
    },
    { view: "skills", label: "Skills", icon: BoltIcon, count: () => skillStore.listed().length },
    { view: "agents", label: "Subagents", icon: PersonIcon, count: () => agentStore.listed().length },
    { view: "hooks", label: "Hooks", icon: HookIcon, count: () => hookStore.listed().length },
    {
      view: "connectors",
      label: "Connectors",
      icon: PlugIcon,
      count: () => connectorStore.list().length,
      needsYou: connectorStore.needsYou,
    },
    { view: "permissions", label: "Permissions", icon: ShieldIcon, count: () => permissionStore.rules().length },
    { view: "plugins", label: "Plugins", icon: BoxIcon, count: () => pluginStore.installed().length },
  ];

  return (
    <nav class="config-sidebar" aria-label="Agent config">
      <div class="config-project">
        <ProjectTile project={project()} />
        <span>
          <b>{project().name}</b>
          <span>Agent config</span>
        </span>
      </div>
      <For each={items}>
        {(item) => (
          <button
            type="button"
            class="config-nav"
            aria-current={configView.get() === item.view ? "page" : undefined}
            onClick={() => configView.set(item.view)}
          >
            <Dynamic component={item.icon} />
            <span>{item.label}</span>
            <Show when={item.needsYou?.()}>
              <span class="config-needs" role="img" aria-label="Needs you" />
            </Show>
            <span class="config-count">{item.count() || ""}</span>
          </button>
        )}
      </For>
      <Show when={watching()}>
        <p class="config-watching">
          <CheckIcon />
          Up to date with the files on disk
        </p>
      </Show>
    </nav>
  );
}
