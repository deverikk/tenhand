import { activePage, type Feature } from "../../core";
import { ConfigPage } from "./ConfigPage";
import { ConfigSidebar } from "./ConfigSidebar";
import { configView, type ConfigView } from "./configView";
import { BoltIcon, BookIcon, ConfigIcon, HookIcon, PersonIcon } from "./icons";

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
      run: open("hooks"),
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
