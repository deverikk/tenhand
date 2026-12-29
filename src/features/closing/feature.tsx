import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createSignal, Show } from "solid-js";
import { executeCommand, toDisposable, type Feature } from "../../core";
import { AWAKE_KEYWORDS } from "../awake";
import { checkingCards } from "../board";
import {
  ARCHIVE_KEYWORDS,
  CHAT_KEYWORDS,
  MESSAGE_BOX_KEYWORDS,
  STYLE_KEYWORDS,
  sessionIds,
  sessionPhaseOf,
  sessionPlace,
  sessionTitle,
  type SessionSummary,
} from "../session";
import { SlidersIcon } from "../../ui/commandIcons";
import { closingStep, isWorking, trayToast, type ClosingFrom, type OnClose, type WorkingItem } from "./closing";
import { ClosingDialog } from "./ClosingDialog";
import { EDITOR_KEYWORDS } from "../editor";
import { UPDATE_KEYWORDS } from "../updates";
import { GeneralSection } from "./GeneralSection";
import { closingSettings } from "./settings";

async function listWorking(): Promise<WorkingItem[]> {
  const ids = sessionIds().filter((id) => isWorking(sessionPhaseOf(id)));
  const checking = checkingCards().filter((card) => !card.sessionId || !ids.includes(card.sessionId));
  if (!ids.length && !checking.length) return [];
  const sessions = await executeCommand<SessionSummary[]>("session.list").catch((): SessionSummary[] => []);
  const item = (id: string | null, title?: string): WorkingItem => {
    const session = sessions.find((other) => other.id === id);
    const phase = id ? sessionPhaseOf(id)?.kind : undefined;
    return {
      title: title ?? sessionTitle({ title: session?.title ?? null }),
      place: session ? sessionPlace(session) : "",
      needsYou: phase === "permission" || phase === "question" || phase === "plan",
    };
  };
  return [...ids.map((id) => item(id)), ...checking.map((card) => item(card.sessionId, card.title))];
}

export const closingFeature: Feature = {
  id: "closing",
  activate(ctx) {
    const [asking, setAsking] = createSignal<WorkingItem[] | null>(null);

    const keepInTray = async (working: number) => {
      await invoke("keep_in_tray");
      if (closingSettings.value().trayExplained) return;
      closingSettings.update({ trayExplained: true });
      const toast = { title: "Tenhand is still running", body: trayToast(working), urgent: false, sound: false };
      await invoke("show_toast", { toast: { ...toast, target: "window" } });
    };
    const act = (choice: Exclude<OnClose, "ask">, working: number) =>
      (choice === "quit" ? invoke("quit") : keepInTray(working)).catch((error) =>
        console.error("[closing] could not close the window", error),
      );

    const request = async (from: ClosingFrom) => {
      void invoke("closing_received");
      const working = await listWorking();
      const step = closingStep(from, closingSettings.value().onClose, working.length);
      if (step !== "ask") return act(step, working.length);
      if (from === "tray") void invoke("show_window");
      setAsking(working);
    };

    const heard = listen<ClosingFrom>("app://closing", ({ payload }) => void request(payload));
    ctx.track(toDisposable(() => void heard.then((stop) => stop())));

    ctx.registerCommand({
      id: "closing.workingCount",
      title: "How many agents would stop",
      category: "App",
      run: async () => (await listWorking()).length,
    });
    ctx.registerOverlay({
      id: "closing",
      component: () => (
        <Show when={asking()} keyed>
          {(working) => (
            <ClosingDialog
              working={working}
              onCancel={() => setAsking(null)}
              onChoose={(choice, always) => {
                if (always) closingSettings.update({ onClose: choice });
                setAsking(null);
                void act(choice, working.length);
              }}
            />
          )}
        </Show>
      ),
    });
    ctx.registerSettingsSection({
      id: "general",
      title: "General",
      description: "Changes apply instantly.",
      icon: SlidersIcon,
      order: 0,
      keywords: [
        "close",
        "closing",
        "quit",
        "exit",
        "tray",
        "startup",
        "window",
        "agents",
        "background",
        ...AWAKE_KEYWORDS,
        ...STYLE_KEYWORDS,
        ...MESSAGE_BOX_KEYWORDS,
        ...CHAT_KEYWORDS,
        ...ARCHIVE_KEYWORDS,
        ...EDITOR_KEYWORDS,
        ...UPDATE_KEYWORDS,
      ],
      component: GeneralSection,
    });
  },
};
