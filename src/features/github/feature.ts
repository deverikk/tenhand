import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createRoot, on } from "solid-js";
import { activePage, toDisposable, type Feature } from "../../core";
import { currentProject } from "../session";
import { repoAccounts } from "../session/repoAccounts";
import { endedNotice, type ClaudeReviewState } from "../session/findings";
import { pullOfReview } from "./pullReview";
import { AccountSection } from "./AccountSection";
import { isHandled, stillNeedsYou } from "./autofix";
import { autofix } from "./autofixStore";
import { PersonIcon, PullIcon } from "./icons";
import { GithubPage } from "./GithubPage";
import { issueStore } from "./issueStore";
import { pullStore } from "./pullStore";
import { PullSidebar } from "./PullSidebar";
import { takeReplies } from "./threadReplies";
import type { GithubNotification, PullTarget } from "./githubEvents";

declare module "../../core/events" {
  interface EventMap {
    "github.notify": GithubNotification;
  }
}

export const githubFeature: Feature = {
  id: "github",
  activate(ctx) {
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type !== "session.message") return;
        const { message } = event.payload;
        if (message.type === "result" && message.subtype === "success") takeReplies(message.result);
      }),
    );
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type !== "review.ended" || event.payload.reason === "stopped") return;
        const pull = pullOfReview(event.payload.sessionId);
        if (!pull) return;
        const here = pullStore.repo();
        const repo = here?.toLowerCase() === pull.repo ? here : pull.repo;
        const viewing = shown() && here === repo && pullStore.selected() === pull.number && document.hasFocus();
        void invoke<ClaudeReviewState>("read_claude_review", { sessionId: event.payload.sessionId }).then((state) =>
          ctx.events.emit("github.notify", {
            kind: "claudeReviewed",
            title: `Claude read #${pull.number}`,
            body: endedNotice(state),
            target: { repo, number: pull.number, tab: "files" },
            viewing,
          }),
        );
      }),
    );
    ctx.registerSettingsSection({
      id: "account",
      title: "Account",
      description: "Tenhand has no account of its own. It keeps your work on this computer.",
      icon: PersonIcon,
      order: 10,
      keywords: ["github", "gh", "sign in", "login", "connected", "token", "pull requests"],
      component: AccountSection,
    });

    let returnTo: string | null = null;
    const shown = () => activePage.get() === "github";
    const toggle = () => {
      if (shown()) return activePage.set(returnTo);
      returnTo = activePage.get();
      activePage.set("github");
    };
    ctx.registerCommand({
      id: "github.pullRequests",
      title: "Show pull requests",
      category: "GitHub",
      palette: true,
      icon: PullIcon,
      run: () => {
        if (!shown()) toggle();
      },
    });
    ctx.registerPage({ id: "github", title: "GitHub", component: GithubPage, sidebar: PullSidebar });

    const openPull = async (target: PullTarget) => {
      if (target.repo !== pullStore.repo()) {
        await openUrl(`https://github.com/${target.repo}/pull/${target.number}`);
        return;
      }
      if (!shown()) toggle();
      issueStore.setView("pulls");
      pullStore.select(target.number);
      pullStore.want({ number: target.number, tab: target.tab });
    };
    ctx.registerCommand({
      id: "github.openPull",
      title: "Open a pull request",
      category: "GitHub",
      run: (target: PullTarget) =>
        void openPull(target).catch((error) => console.error("[github] could not open the pull request", error)),
    });

    createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      createEffect(on(currentProject.folder, (folder) => void pullStore.open(folder)));
      createEffect(on(repoAccounts.changes, () => pullStore.reopen(), { defer: true }));
    });
    ctx.track(toDisposable(pullStore.keepChecking()));
    ctx.track(toDisposable(autofix.run()));
    ctx.registerCommand({
      id: "github.speaksForSession",
      title: "Whether a session fixes a pull request by itself",
      category: "GitHub",
      run: ({ sessionId }: { sessionId: string }) => autofix.speaksFor(sessionId),
    });
    ctx.track(
      toDisposable(
        pullStore.onNotices((notices) => {
          for (const notice of notices) {
            if (isHandled(autofix.of(notice.target.repo, notice.target.number), notice.kind)) continue;
            const viewing = shown() && pullStore.selected() === notice.target.number && document.hasFocus();
            if (viewing) pullStore.setBanner(notice);
            ctx.events.emit("github.notify", { ...notice, viewing });
          }
        }),
      ),
    );
    ctx.registerActivityBarItem({
      id: "github",
      title: "GitHub",
      icon: PullIcon,
      order: 10,
      command: "github.pullRequests",
      active: shown,
      badge: () => {
        const list = pullStore.list();
        const count =
          list?.pulls.filter((pull) => stillNeedsYou(autofix.of(pullStore.repo(), pull.number), pull, list.viewer))
            .length ?? 0;
        return count ? `${count} need${count === 1 ? "s" : ""} you` : null;
      },
      run: toggle,
    });
  },
};
