import { createSignal, Show } from "solid-js";
import { executeCommand, type Feature } from "../../core";
import { AllowIcon } from "../../ui/commandIcons";
import { firstRun } from "./checks";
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
    ctx.registerSettingsSection({
      id: "setup",
      title: "Setup",
      description: "What Tenhand needs on this PC.",
      icon: AllowIcon,
      order: 40,
      keywords: SETUP_KEYWORDS,
      component: SetupSection,
    });
  },
};
