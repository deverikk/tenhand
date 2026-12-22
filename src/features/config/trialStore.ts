import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createRoot, createSignal } from "solid-js";
import { events } from "../../core";
import type { ChannelEvent } from "../session/feature";
import type { PermissionReply, PermissionRequest } from "../session/protocol";
import { createRuns } from "../session/runs";
import type { Skill } from "./skills";

export interface Trial {
  id: string;
  /** The skill being tried, by its file. */
  path: string;
  name: string;
  cwd: string;
}

/** One try at a time. It has its own runs, so the app never takes it for a session. */
export const trialStore = createRoot(() => {
  const runs = createRuns();
  const [trial, setTrial] = createSignal<Trial | null>(null);
  const [took, setTook] = createSignal<number | null>(null);

  const follow = (event: ChannelEvent) => {
    runs.handle(event);
    const running = trial();
    if (event.type !== "session.ended" || event.payload.sessionId !== running?.id) return;
    setTook(Date.now() - (runs.get(running.id)?.turns[0]?.startedAt ?? Date.now()));
  };
  void listen<ChannelEvent>("sidecar://trial", ({ payload }) => follow(payload));
  events.on("sidecar.event", ({ payload }) => {
    if (payload.type === "sidecar.exited") runs.handle(payload);
  });

  const stop = async (id: string) => {
    if (runs.running(id)) await invoke("stop_trial", { id });
  };
  const discard = async (id: string) => {
    try {
      await stop(id);
      await invoke("close_trial", { id });
    } catch (reason) {
      console.error("[config] the copy is deleted when Tenhand starts again", reason);
    }
    runs.forget(id);
  };
  const close = () => {
    const last = trial();
    setTrial(null);
    if (last) void discard(last.id);
  };

  return {
    trial,
    run: () => (trial() ? runs.get(trial()!.id) : undefined),
    running: () => !!trial() && runs.running(trial()!.id),
    /** How long the last run took, once it's over. */
    took,
    close,
    stop: () => (trial() ? stop(trial()!.id) : Promise.resolve()),
    async start(skill: Skill, name: string, text: string, folder: string, prompt: string) {
      close();
      const id = `try-${crypto.randomUUID()}`;
      setTook(null);
      setTrial({ id, path: skill.path, name, cwd: "" });
      runs.begin(id, prompt, null);
      try {
        const cwd = await invoke<string>("start_trial", {
          id,
          folder: folder || null,
          skill: { path: skill.path, name, command: skill.command, text },
          prompt,
        });
        if (trial()?.id === id) setTrial((now) => now && { ...now, cwd });
        else await discard(id);
      } catch (reason) {
        runs.fail(id, String(reason));
      }
    },
    async answer(request: PermissionRequest, reply: PermissionReply) {
      const { sessionId, requestId } = request;
      runs.setAnswering(sessionId, true);
      try {
        await invoke("respond_permission", { sessionId, requestId, ...reply });
      } catch (reason) {
        runs.setAnswering(sessionId, false);
        console.error("[config] could not answer the trial", reason);
      }
    },
  };
});
