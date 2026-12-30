import { hookStore } from "./hookStore";
import { activePage, type Feature } from "../../core";
import type { HooksPlace } from "../session";
import { ConfigPage } from "./ConfigPage";
import { ConfigSidebar } from "./ConfigSidebar";
import { configView, type ConfigView } from "./configView";
import { BoltIcon, BookIcon, BoxIcon, ConfigIcon, HookIcon, PersonIcon, PlugIcon, ShieldIcon } from "./icons";

export const configFeature: Feature = {
  id: "config",
  activate(ctx) {
    let returnTo: string | null = null;
    const shown = () => activePage.get() === "config";
    const toggle = () => {
      if (shown()) return activePage.set(returnTo);
      returnTo = activePage.get();
      activePage.set("config");
    };
    ctx.registerCommand({
      id: "config.open",
      title: "Show agent config",
      description: "The files that tell Claude how to work here",
      category: "Agent config",
      palette: true,
      icon: ConfigIcon,
      run: () => {
        if (!shown()) toggle();
      },
    });
    const open = (view: ConfigView) => () => {
      configView.set(view);
      if (!shown()) toggle();
    };
    ctx.registerCommand({
      id: "config.instructions",
      title: "Show instructions",
      description: "What Claude reads when a session starts",
      category: "Agent config",
      palette: true,
      icon: BookIcon,
      run: open("instructions"),
    });
    ctx.registerCommand({
      id: "config.skills",
      title: "Show skills",
      description: "Guides Claude opens when a task calls for them",
      category: "Agent config",
      palette: true,
      icon: BoltIcon,
      run: open("skills"),
    });
    ctx.registerCommand({
      id: "config.agents",
      title: "Show subagents",
      description: "Helpers Claude hands work to",
      category: "Agent config",
      palette: true,
      icon: PersonIcon,
      run: open("agents"),
    });
    ctx.registerCommand({
      id: "config.hooks",
      title: "Show hooks",
      description: "Commands that run by themselves",
      category: "Agent config",
      palette: true,
      icon: HookIcon,
      run: (place?: HooksPlace) => {
        hookStore.lookIn(place?.folder ? place : null);
        open("hooks")();
      },
    });
    ctx.registerCommand({
      id: "config.connectors",
      title: "Show connectors",
      description: "Tools Claude gets from other services, also called MCP servers",
      category: "Agent config",
      palette: true,
      icon: PlugIcon,
      run: open("connectors"),
    });
    ctx.registerCommand({
      id: "config.permissions",
      title: "Show permissions",
      description: "What Claude may do without asking",
      category: "Agent config",
      palette: true,
      icon: ShieldIcon,
      run: open("permissions"),
    });
    ctx.registerCommand({
      id: "config.plugins",
      title: "Show plugins",
      description: "Bundles of skills, subagents, hooks and connectors",
      category: "Agent config",
      palette: true,
      icon: BoxIcon,
      run: open("plugins"),
    });
    ctx.registerPage({ id: "config", title: "Agent config", component: ConfigPage, sidebar: ConfigSidebar });
    ctx.registerActivityBarItem({
      id: "config",
      title: "Agent config",
      icon: ConfigIcon,
      order: 20,
      command: "config.open",
      active: shown,
      run: toggle,
    });
  },
};
