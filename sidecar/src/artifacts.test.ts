import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { artifactName, artifactRequests, keepVersions, showArtifact } from "./artifacts.ts";

test("artifact names are plain files with an extension for their type", () => {
  assert.equal(artifactName({ name: "notes", type: "markdown", content: "" }), "notes.md");
  assert.equal(artifactName({ name: "../../etc/passwd", content: "" }), "passwd.txt");
  assert.equal(artifactName({ name: "a:b?.html", content: "" }), "a-b-.html");
  assert.equal(artifactName({ name: ".hidden", type: "html", content: "" }), "hidden.html");
  assert.equal(artifactName({ path: "docs/flow.svg" }), "flow.svg");
  assert.equal(artifactName({ content: "", type: "svg" }), "artifact.svg");
});

test("shows written content and project files, but nothing from outside", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "tenhand-artifacts-"));
  const outside = await mkdtemp(join(tmpdir(), "tenhand-outside-"));
  try {
    assert.equal(await showArtifact(cwd, { content: "# Hi", name: "notes", type: "markdown" }), "notes.md");
    assert.equal(await readFile(join(cwd, ".artifacts", "notes.md"), "utf8"), "# Hi");
    assert.equal(await readFile(join(cwd, ".artifacts", ".gitignore"), "utf8"), "*\n");

    await writeFile(join(cwd, "chart.svg"), "<svg/>");
    assert.equal(await showArtifact(cwd, { path: "chart.svg" }), "chart.svg");
    assert.equal(await readFile(join(cwd, ".artifacts", "chart.svg"), "utf8"), "<svg/>");

    await writeFile(join(outside, "secret.txt"), "no");
    await assert.rejects(showArtifact(cwd, { path: join(outside, "secret.txt") }), /not a file in this project/);
    await assert.rejects(showArtifact(cwd, { path: "../x" }));
    await assert.rejects(showArtifact(cwd, {}), /either path or content/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("finds a file by its path from where the session started, and keeps it with the work", async () => {
  const start = await mkdtemp(join(tmpdir(), "tenhand-artifacts-"));
  const work = join(start, "web");
  try {
    await mkdir(work);
    await writeFile(join(work, "chart.svg"), "<svg/>");
    assert.equal(await showArtifact(work, { path: "web/chart.svg" }, start), "chart.svg");
    assert.equal(await readFile(join(work, ".artifacts", "chart.svg"), "utf8"), "<svg/>");
    await assert.rejects(showArtifact(work, { path: "../x" }, start));
  } finally {
    await rm(start, { recursive: true, force: true });
  }
});

test("holds the next step until what was written is kept", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "tenhand-artifacts-"));
  try {
    const asked: string[] = [];
    const [matcher] = keepVersions(cwd, "s1", (requestId) => asked.push(requestId))!.PostToolUse!;
    const [hook] = matcher!.hooks;
    const run = () => hook!({} as never, undefined, { signal: new AbortController().signal });
    assert.deepEqual(await run(), {});
    assert.equal(asked.length, 0);

    await showArtifact(cwd, { content: "# Hi", name: "notes.md" });
    let done = false;
    const held = run().then(() => (done = true));
    while (!asked.length) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(done, false);
    artifactRequests.answer(asked[0]!, {});
    await held;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
