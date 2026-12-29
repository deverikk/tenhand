import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { executeCommand, ownWindow, toDisposable, type Feature } from "../../core";
import { RestartIcon } from "../../ui/commandIcons";
import { askConfirm } from "../../ui/confirm";
import { setUpdateStatus, updateStatus } from "./status";
import { restartQuestion, type UpdateStatus } from "./updates";

const openSettings = { command: "settings.open", args: { section: "general" } };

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
