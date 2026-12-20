import type { Feature } from "../../core";
import { AccountSection } from "./AccountSection";
import { PersonIcon } from "./icons";

export const githubFeature: Feature = {
  id: "github",
  activate(ctx) {
    ctx.registerSettingsSection({
      id: "account",
      title: "Account",
      description: "Tenhand has no account of its own. It keeps your work on this computer.",
      icon: PersonIcon,
      order: 10,
      keywords: ["github", "gh", "sign in", "login", "connected", "token", "pull requests"],
      component: AccountSection,
    });
  },
};
