import type { Feature, SettingsSectionProps } from "../../core";
import { PersonIcon } from "../config/icons";
import { GitHubAccounts } from "../github";
import { ClaudeAccounts } from "./ClaudeAccounts";
import { claudeAccounts } from "./store";

const AccountPage = (props: SettingsSectionProps) => (
  <>
    <ClaudeAccounts query={props.query} />
    <GitHubAccounts query={props.query} />
  </>
);

export const accountsFeature: Feature = {
  id: "accounts",
  activate(ctx) {
    ctx.track(claudeAccounts.follow());
    void claudeAccounts.check().catch((error) => console.error("[accounts] could not check the accounts", error));

    ctx.registerSettingsSection({
      id: "account",
      title: "Account",
      description:
        "Tenhand has no account of its own. It uses your Claude Code sign-ins, and keeps your work on this computer.",
      icon: PersonIcon,
      order: 10,
      keywords: ["claude", "github", "gh", "sign in", "login", "connected", "token", "plan", "billing", "privacy"],
      component: AccountPage,
    });
  },
};
