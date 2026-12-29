import { createSignal, Show } from "solid-js";
import { executeCommand, ownWindow, type Feature } from "../../core";
import { AllowIcon, FileIcon, ProjectIcon } from "../../ui/commandIcons";
import { firstRun } from "./checks";
import { diagnostics } from "./diagnostics";
import { DIAGNOSTICS_KEYWORDS } from "./DiagnosticsRow";
import { FirstRun } from "./FirstRun";
import { readiness, setupSettings } from "./readiness";
import { SETUP_KEYWORDS, SetupSection } from "./SetupSection";
import { TOUR_KEYWORDS } from "./TourRow";
import { Welcome } from "./Welcome";

export const setupFeature: Feature = {
  id: "setup",
  activate(ctx) {
    const [asking, setAsking] = createSignal(false);
    const [welcome, setWelcome] = createSignal<"first" | "again" | null>(null);
    const finish = () => {
      setupSettings.update({ done: true });
      setAsking(false);
    };

    const start = async () => {
      await readiness.check();
      const next = firstRun(readiness.checks() ?? []);
      if (readiness.failed() || next === "later") return;
      if (next === "done") finish();
      else setAsking(true);
    };
    if (!ownWindow) {
      if (!setupSettings.value().done) void start();
      if (!setupSettings.value().welcomed) setWelcome("first");
    }
    const leaveWelcome = () => {
      setupSettings.update({ welcomed: true });
      setWelcome(null);
    };

    ctx.registerOverlay({
      id: "setup",
      component: () => (
        <Show
          when={welcome()}
          fallback={
            <Show when={asking()}>
              <FirstRun onDone={finish} />
            </Show>
          }
          keyed
        >
          {(why) => <Welcome touring={why === "again"} missing={asking()} onDone={leaveWelcome} />}
        </Show>
      ),
    });
    ctx.registerCommand({
      id: "setup.tour",
      title: "Take the tour",
      description: "What Tenhand can do and how, in ten short steps",
      category: "Settings",
      palette: true,
      icon: ProjectIcon,
      run: () => void setWelcome("again"),
    });
    ctx.registerCommand({
      id: "setup.check",
      title: "Check setup",
      category: "Settings",
      palette: true,
      icon: AllowIcon,
      run: () => executeCommand("settings.open", { section: "setup" }),
    });
    ctx.registerCommand({
      id: "setup.diagnostics",
      title: "Copy diagnostics",
      category: "Settings",
      palette: true,
      icon: FileIcon,
      run: async () => {
        await executeCommand("settings.open", { section: "setup" });
        await diagnostics.read();
      },
    });
    ctx.registerSettingsSection({
      id: "setup",
      title: "Setup",
      description: "What Tenhand needs on this PC, and details for a bug report.",
      icon: AllowIcon,
      order: 40,
      keywords: [...SETUP_KEYWORDS, ...TOUR_KEYWORDS, ...DIAGNOSTICS_KEYWORDS],
      component: SetupSection,
    });
  },
};
