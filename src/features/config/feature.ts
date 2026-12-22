import { activePage, type Feature } from "../../core";
import { ConfigSidebar } from "./ConfigSidebar";
import { ConfigIcon } from "./icons";
import { InstructionsPage } from "./InstructionsPage";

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
    ctx.registerPage({ id: "config", title: "Agent config", component: InstructionsPage, sidebar: ConfigSidebar });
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
