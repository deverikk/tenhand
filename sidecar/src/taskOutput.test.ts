import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { TaskOutputs } from "./taskOutput.ts";

let folder: string;
before(async () => void (folder = await mkdtemp(join(tmpdir(), "tenhand-output-"))));
after(() => rm(folder, { recursive: true }));

const launched = (id: string, path: string) =>
  ({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "t1",
          content: `Command running in background with ID: ${id}. Output is being written to: ${path}. You will be notified when it completes.`,
        },
      ],
    },
  }) as unknown as SDKMessage;

test("reads what a command has written so far, and only when there is more", async () => {
  const path = join(folder, "b1.output");
  await writeFile(path, "ready on 5173\n");
  const outputs = new TaskOutputs();
  outputs.note(launched("b1", path));
  assert.deepEqual(await outputs.read("b1", 1000), { text: "ready on 5173\n", size: 14, cut: false });
  assert.equal(await outputs.read("b1", 1000, 14), null);
});

test("keeps whole lines from the end of a long output", async () => {
  const path = join(folder, "b2.output");
  await writeFile(path, "first line\nsecond line\nthird line\n");
  const outputs = new TaskOutputs();
  outputs.note({
    type: "system",
    subtype: "task_notification",
    task_id: "b2",
    output_file: path,
  } as unknown as SDKMessage);
  assert.deepEqual(await outputs.read("b2", 15), { text: "third line\n", size: 34, cut: true });
});

test("reads nothing it wasn't told about", async () => {
  assert.equal(await new TaskOutputs().read("b3", 100), null);
});
