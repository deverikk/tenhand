import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createSignal, Show } from "solid-js";
import { executeCommand, ownWindow, storedSettings, toDisposable, type Feature } from "../../core";
import { FileIcon, RestartIcon } from "../../ui/commandIcons";
import { askConfirm } from "../../ui/confirm";
import { releases } from "./releases";
import { setUpdateStatus, updateStatus } from "./status";
import { restartQuestion, type UpdateStatus } from "./updates";
import { parseSeen, updateNews } from "./whatsNew";
import { WhatsNewDialog, type ShownNews } from "./WhatsNewDialog";

const openSettings = { command: "settings.open", args: { section: "general" } };
const lastVersion = storedSettings("tenhand.lastVersion", parseSeen);

export const updatesFeature: Feature = {
  id: "updates",
  activate(ctx) {
    let announced: string | undefined;
    const follow = (status: UpdateStatus) => {
      setUpdateStatus(status);
      if (status.state !== "ready" || status.version === announced || ownWindow) return;
      announced = status.version;
      ctx.events.emit("notifications.post", {
        sessionId: null,
        kind: "finished",
        title: `Tenhand ${status.version} is ready`,
        body: "Restart to update.",
        urgent: false,
        silent: true,
        open: openSettings,
        actions: [{ label: "Restart", command: "updates.restart" }],
      });
    };
    const report = (error: unknown) => console.error("[updates]", error);

    const heard = listen<UpdateStatus>("app://update", ({ payload }) => follow(payload));
    ctx.track(toDisposable(() => void heard.then((stop) => stop())));
    void heard
      .then(() => invoke<UpdateStatus>("update_status"))
      .then(follow)
      .catch(report);

    const [news, setNews] = createSignal<ShownNews | null>(null);
    const announceNews = async () => {
      const current = await getVersion();
      const since = lastVersion.value().version;
      if (current === since) return;
      lastVersion.update({ version: current });
      const text = updateNews(releases, current, since);
      if (!text) return;
      const show = { command: "updates.whatsNew", args: { since } };
      ctx.events.emit("notifications.post", {
        sessionId: null,
        kind: "finished",
        ...text,
        urgent: false,
        silent: true,
        aboutApp: true,
        open: show,
        actions: [{ label: "What’s new", ...show }],
      });
    };
    if (!ownWindow) void announceNews().catch(report);

    ctx.registerOverlay({
      id: "updates.whatsNew",
      component: () => (
        <Show when={news()} keyed>
          {(shown) => <WhatsNewDialog news={shown} onClose={() => setNews(null)} />}
        </Show>
      ),
    });
    ctx.registerCommand({
      id: "updates.whatsNew",
      title: "What's new in Tenhand",
      description: "What changed in this version and earlier ones",
      category: "Settings",
      palette: true,
      icon: FileIcon,
      run: async (args?: { since?: string }) => {
        setNews({ current: await getVersion(), since: args?.since });
      },
    });
    ctx.registerCommand({
      id: "updates.check",
      title: "Check for updates",
      category: "Settings",
      palette: true,
      icon: RestartIcon,
      run: async () => {
        await executeCommand("settings.open", openSettings.args);
        await invoke("check_for_updates");
      },
    });
    ctx.registerCommand({
      id: "updates.restart",
      title: "Restart to update",
      category: "Settings",
      run: async () => {
        // An old notification can still ask for it.
        if (updateStatus().state !== "ready") return executeCommand("settings.open", openSettings.args);
        const working = await executeCommand<number>("closing.workingCount");
        if (working) {
          await invoke("show_window");
          if (!(await askConfirm(restartQuestion(working)))) return;
        }
        await invoke("install_update");
      },
    });
  },
};
