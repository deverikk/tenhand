import { createEffect, createRoot, createSignal, on, onCleanup } from "solid-js";
import { executeCommand } from "../../core";
import type { ChannelEvent } from "./feature";
import type { TaskOutput } from "./protocol";

export interface ReadTaskOutput {
  sessionId: string;
  taskId: string;
  most: number;
  known?: number;
}

const EVERY = 1000;

const keyOf = ({ taskId, most }: Pick<ReadTaskOutput, "taskId" | "most">) => `${taskId}/${most}`;

/** What background tasks have written, as far as somebody is looking at it. */
export const taskOutputs = createRoot(() => {
  const [outputs, setOutputs] = createSignal<ReadonlyMap<string, TaskOutput>>(new Map());
  return {
    get: (taskId: string, most: number) => outputs().get(keyOf({ taskId, most })),
    handle(event: ChannelEvent) {
      if (event.type !== "task.output") return;
      const { output, ...from } = event.payload;
      setOutputs((all) => new Map(all).set(keyOf(from), output));
    },
  };
});

/** Follows a task's output while the component using it is shown. */
export function followOutput(sessionId: string, taskId: string, most: number, running: () => boolean) {
  const read = () =>
    void executeCommand("session.readTaskOutput", {
      sessionId,
      taskId,
      most,
      known: taskOutputs.get(taskId, most)?.size,
    } satisfies ReadTaskOutput).catch((error) => console.error("[session] could not read a task's output", error));
  createEffect(
    on(running, (still) => {
      read();
      if (!still) return;
      const timer = setInterval(read, EVERY);
      onCleanup(() => clearInterval(timer));
    }),
  );
  return () => taskOutputs.get(taskId, most);
}
