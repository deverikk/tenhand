import { For, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { currentProject, projectFor, ProjectTile } from "../session";
import { agentStore } from "./agentStore";
import { configView, type ConfigView } from "./configView";
import { hookStore } from "./hookStore";
import { BoltIcon, BookIcon, HookIcon, PersonIcon } from "./icons";
import { instructionStore } from "./instructionStore";
import { skillStore } from "./skillStore";
import "./Config.css";

export function ConfigSidebar() {
  const project = () => projectFor(currentProject.folder());
  const items: { view: ConfigView; label: string; icon: Component; count(): number }[] = [
    {
      view: "instructions",
      label: "Instructions",
      icon: BookIcon,
      count: () => instructionStore.groups().reduce((sum, { rows }) => sum + rows.length, 0),
    },
    { view: "skills", label: "Skills", icon: BoltIcon, count: () => skillStore.listed().length },
    { view: "agents", label: "Subagents", icon: PersonIcon, count: () => agentStore.listed().length },
    { view: "hooks", label: "Hooks", icon: HookIcon, count: () => hookStore.listed().length },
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
            <span class="config-count">{item.count() || ""}</span>
          </button>
        )}
      </For>
    </nav>
  );
}
