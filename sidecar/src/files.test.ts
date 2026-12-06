import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { currentContent } from "./files.ts";

describe("currentContent", () => {
  let dir = "";
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "navarch-files-"));
    await writeFile(join(dir, "a.txt"), "hello\n");
    await writeFile(join(dir, "big.txt"), "x".repeat(1024 * 1024 + 1));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it("reads the file a file tool would change", async () => {
    assert.equal(await currentContent("Edit", { file_path: join(dir, "a.txt") }), "hello\n");
    assert.equal(await currentContent("Write", { file_path: join(dir, "a.txt") }), "hello\n");
  });

  it("tells a new file apart from one it can't show", async () => {
    assert.equal(await currentContent("Write", { file_path: join(dir, "new.txt") }), null);
    assert.equal(await currentContent("Write", { file_path: join(dir, "big.txt") }), undefined);
    assert.equal(await currentContent("Write", { file_path: dir }), undefined);
  });

  it("ignores tools that don't change files", async () => {
    assert.equal(await currentContent("Read", { file_path: join(dir, "a.txt") }), undefined);
    assert.equal(await currentContent("Edit", {}), undefined);
  });
});
