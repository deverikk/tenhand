import { createSignal, Show } from "solid-js";
import { executeCommand, type Feature } from "../../core";
import { AllowIcon, FileIcon } from "../../ui/commandIcons";
import { firstRun } from "./checks";
import { diagnostics } from "./diagnostics";
import { DIAGNOSTICS_KEYWORDS } from "./DiagnosticsRow";
import { FirstRun } from "./FirstRun";
import { readiness, setupSettings } from "./readiness";
import { SETUP_KEYWORDS, SetupSection } from "./SetupSection";

export const setupFeature: Feature = {
  id: "setup",
  activate(ctx) {
    const [asking, setAsking] = createSignal(false);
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
    if (!setupSettings.value().done) void start();

    ctx.registerOverlay({
      id: "setup",
      component: () => (
        <Show when={asking()}>
          <FirstRun onDone={finish} />
        </Show>
      ),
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
      keywords: [...SETUP_KEYWORDS, ...DIAGNOSTICS_KEYWORDS],
      component: SetupSection,
    });
  },
};
