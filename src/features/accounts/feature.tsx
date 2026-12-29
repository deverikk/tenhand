import { createEffect, createRoot, on } from "solid-js";
import {
  executeCommand,
  openActivityBarPopup,
  toDisposable,
  type Feature,
  type SettingsSectionProps,
} from "../../core";
import { PersonIcon } from "../config/icons";
import { GitHubAccounts } from "../github";
import { labelOf } from "./accounts";
import { AccountSwitcher } from "./AccountSwitcher";
import { Avatar } from "./Avatar";
import { ClaudeAccounts } from "./ClaudeAccounts";
import { claudeAccounts } from "./store";

const AccountPage = (props: SettingsSectionProps) => (
  <>
    <ClaudeAccounts query={props.query} />
    <GitHubAccounts query={props.query} />
  </>
);

const current = () => claudeAccounts.find(claudeAccounts.inUse());
const CurrentAvatar = () => <Avatar account={current()} />;

export const accountsFeature: Feature = {
  id: "accounts",
  activate(ctx) {
    ctx.track(claudeAccounts.follow());
    void claudeAccounts.check().catch((error) => console.error("[accounts] could not check the accounts", error));

    // Another account can have other models.
    createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      createEffect(
        on(claudeAccounts.inUse, () => void executeCommand("session.listModels").catch(() => {}), { defer: true }),
      );
    });

    ctx.registerActivityBarItem({
      id: "claude-account",
      title: "Claude account",
      icon: CurrentAvatar,
      placement: "bottom",
      order: 90,
      visible: claudeAccounts.several,
      hint: () => (current() ? labelOf(current()!) : null),
      popup: AccountSwitcher,
    });
    ctx.registerCommand({
      id: "accounts.switch",
      title: "Switch Claude account",
      description: "The one new sessions use",
      category: "Claude",
      palette: true,
      icon: PersonIcon,
      enabled: claudeAccounts.several,
      run: () => openActivityBarPopup("claude-account"),
    });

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
