import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toDisposable, type Feature } from "../../core";
import type { SdkMessage } from "./messages";
import { SessionPane } from "./SessionPane";

export interface SidecarEvent {
  type: string;
  v: number;
  ts: number;
  payload: {
    sessionId?: string;
    message?: SdkMessage;
    reason?: string;
    error?: string | null;
    restarting?: boolean;
    command?: { type?: string; sessionId?: string };
  };
}

declare module "../../core/events" {
  interface EventMap {
    "sidecar.event": SidecarEvent;
  }
}

export interface StartSession {
  sessionId: string;
  cwd: string | null;
  prompt: string;
  resume: boolean;
}

export interface StopSession {
  sessionId: string;
}

export const sessionFeature: Feature = {
  id: "session",
  activate(ctx) {
    const unlisten = listen<SidecarEvent>("sidecar://event", (e) => ctx.events.emit("sidecar.event", e.payload));
    ctx.track(toDisposable(() => void unlisten.then((stop) => stop())));

    ctx.registerCommand({
      id: "session.start",
      title: "Start a session",
      category: "Session",
      run: (args: StartSession) => invoke("start_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.stop",
      title: "Stop the running reply",
      category: "Session",
      run: (args: StopSession) => invoke("stop_session", { ...args }),
    });
    ctx.registerCommand({
      id: "session.chooseFolder",
      title: "Choose the working folder",
      category: "Session",
      run: ({ defaultPath }: { defaultPath?: string } = {}) =>
        open({ directory: true, title: "Choose the folder Claude works in", defaultPath }),
    });
    ctx.registerCommand({
      id: "session.foldersExist",
      title: "Check which folders exist",
      category: "Session",
      run: ({ paths }: { paths: string[] }) => invoke<boolean[]>("folders_exist", { paths }),
    });
    ctx.registerCommand({
      id: "session.revealFolder",
      title: "Show the working folder in File Explorer",
      category: "Session",
      run: ({ path }: { path: string }) => revealItemInDir(path),
    });
    ctx.registerCommand({
      id: "sidecar.restart",
      title: "Restart the Claude Code connection",
      category: "Session",
      run: () => invoke("restart_sidecar"),
    });
    ctx.registerCommand({
      id: "sidecar.status",
      title: "Check the Claude Code connection",
      category: "Session",
      run: () => invoke<string>("sidecar_status"),
    });
    ctx.registerPane({ id: "session", title: "Session", component: SessionPane });
  },
};
