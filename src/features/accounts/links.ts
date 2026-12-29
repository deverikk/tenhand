import { openUrl } from "@tauri-apps/plugin-opener";

/** What only claude.ai can change. */
export const LINKS = [
  {
    title: "Profile and account",
    detail: "Name, email, log out of all devices, delete the account",
    url: "https://claude.ai/settings/account",
  },
  {
    title: "Plan and billing",
    detail: "Change the plan, payment and invoices",
    url: "https://claude.ai/settings/billing",
  },
  {
    title: "Usage credits",
    detail: "Go on after a limit, and the monthly cap",
    url: "https://claude.ai/settings/usage",
  },
  {
    title: "Privacy",
    detail: "Whether chats help improve Claude, and exporting your data",
    url: "https://claude.ai/settings/data-privacy-controls",
  },
  {
    title: "Connectors",
    detail: "What this account brings to Claude",
    url: "https://claude.ai/settings/connectors",
  },
];

export const CONSOLE_LINK = {
  title: "Anthropic Console",
  detail: "Keys, credits, members and spending",
  url: "https://platform.claude.com/",
};

export const openPage = (url: string) =>
  void openUrl(url).catch((error) => console.error("[accounts] could not open the page", error));
