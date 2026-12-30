import { createEffect, createMemo, createRoot, on, onCleanup } from "solid-js";
import { activePage, executeCommand, ownWindow, toDisposable, type Feature } from "../../core";
import { setLoopsWait } from "../session";
import { plan } from "../usage";
import { LoopIcon } from "./icons";
import { askingText, MOST_STRIKES } from "./loops";
import { LoopsPage } from "./LoopsPage";
import { readReport, REPORT_TOOL } from "./report";
import { loops } from "./store";

const READ_PLAN_EVERY = 10 * 60_000;

export const loopsFeature: Feature = {
  id: "loops",
  activate(ctx) {
    // Two windows at work would start everything twice.
    if (ownWindow) return;
    let returnTo: string | null = null;
    const shown = () => activePage.get() === "loops";
    const show = () => {
      if (shown()) return;
      returnTo = activePage.get();
      activePage.set("loops");
    };

    ctx.track(toDisposable(loops.run()));
    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        if (event.type !== "session.message") return;
        const { sessionId, message } = event.payload;
        if (message.type !== "assistant" || message.parent_tool_use_id) return;
        for (const block of message.message.content) {
          const report = block.type === "tool_use" && block.name === REPORT_TOOL ? readReport(block.input) : null;
          if (report) loops.report(sessionId, report).catch((error) => console.error("[loops]", error));
        }
      }),
    );
    createRoot((dispose) => {
      const waiting = createMemo(() =>
        loops.everywhere().some((loop) => loop.on && loop.allowed && loop.strikes < MOST_STRIKES),
      );
      createEffect(() => {
        setLoopsWait(waiting());
        if (!waiting()) return;
        const timer = setInterval(plan.refresh, READ_PLAN_EVERY);
        onCleanup(() => clearInterval(timer));
      });
      createEffect(on(loops.project, () => void loops.refresh()));
      ctx.track(toDisposable(dispose));
    });

    ctx.registerPage({ id: "loops", title: "Loops", component: LoopsPage });
    ctx.registerCommand({
      id: "loops.show",
      title: "Show loops",
      description: "Work that Claude looks for and does by itself",
      category: "Loops",
      palette: true,
      icon: LoopIcon,
      run: show,
    });
    ctx.registerCommand({
      id: "loops.open",
      title: "Open a loop",
      category: "Loops",
      async run({ folder, name }: { folder: string; name: string }) {
        await executeCommand("project.openHome", { path: folder });
        loops.choose(name);
        show();
      },
    });
    ctx.registerCommand({
      id: "loops.ownsSession",
      title: "Whether a loop is at work in a session",
      category: "Loops",
      run: ({ sessionId }: { sessionId: string }) => loops.inLoop(sessionId),
    });
    ctx.registerActivityBarItem({
      id: "loops",
      title: "Loops",
      icon: LoopIcon,
      order: 6,
      command: "loops.show",
      active: shown,
      badge: () => askingText(loops.asking().length) || null,
      run: () => (shown() ? activePage.set(returnTo) : show()),
    });
  },
};
