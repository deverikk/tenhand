import type { TableAnswer, TableCalls } from "./table.worker";

/** Asks the worker that holds the file, so a large one never holds up the window. */
export function openTable() {
  const worker = new Worker(new URL("./table.worker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let last = 0;
  worker.onmessage = ({ data }: MessageEvent<TableAnswer>) => {
    const asked = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) asked?.reject(new Error(data.error));
    else asked?.resolve(data.value);
  };
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(new Error("The table couldn't be read."));
    waiting.clear();
  };
  return {
    ask<K extends keyof TableCalls>(name: K, args: Parameters<TableCalls[K]>[0], transfer: Transferable[] = []) {
      return new Promise<ReturnType<TableCalls[K]>>((resolve, reject) => {
        waiting.set(++last, { resolve: resolve as (value: unknown) => void, reject });
        worker.postMessage({ id: last, name, args }, transfer);
      });
    },
    close: () => worker.terminate(),
  };
}

export type Table = ReturnType<typeof openTable>;
