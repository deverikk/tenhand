import { createEffect, createMemo, createResource, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Strip } from "../../ui/Strip";
import { readArtifact, type ArtifactFile } from "./artifacts";
import { Page } from "./ArtifactContent";
import { askAbout, compile, loadPart, partsFor, readTrouble, runScripts, type Trouble } from "./react";

/** A React component in the same closed frame as a page. It is compiled here and only run in there. */
export function ReactPage(props: { cwd: string; file: ArtifactFile; reloads: number; version?: number }) {
  let frame: HTMLIFrameElement | undefined;
  let sent = new Set<string>();
  let run = 0;
  let showing = false;
  const [ready, setReady] = createSignal(0);
  const [trouble, setTrouble] = createSignal<Trouble | null>(null);

  const [source] = createResource(
    () => props.version ?? `disk ${props.file.modified}`,
    async () => new TextDecoder().decode(await readArtifact(props.cwd, props.file.name, props.version)),
  );

  onMount(() => {
    const heard = ({ source, data }: MessageEvent) => {
      if (!frame || source !== frame.contentWindow || typeof data !== "object" || !data) return;
      if (data.artifact === "ready") {
        sent = new Set();
        showing = false;
        setReady((n) => n + 1);
      } else if (data.id !== run) return;
      else if (data.artifact === "shown") {
        showing = true;
        setTrouble(null);
      } else if (data.artifact === "failed") setTrouble(readTrouble(data));
    };
    addEventListener("message", heard);
    onCleanup(() => removeEventListener("message", heard));
  });

  const start = async (text: string) => {
    const id = ++run;
    const { name } = props.file;
    const compiled = await compile(name, text);
    if (id !== run) return;
    if (!("code" in compiled)) return setTrouble({ ...compiled, missing: null, showing });
    const parts = partsFor(compiled.code);
    const scripts = await Promise.all(parts.map(loadPart));
    if (id !== run) return;
    const fresh = scripts.filter((_, i) => !sent.has(parts[i]));
    parts.forEach((part) => sent.add(part));
    // A frame without an origin of its own can't be named as the target.
    frame?.contentWindow?.postMessage({ scripts: [...fresh, ...runScripts(id, name, compiled.code)] }, "*");
  };
  const text = createMemo(() => (source.error ? undefined : source.latest));
  createEffect(
    on([ready, text], ([loads, now]) => {
      if (!loads || now === undefined) return;
      start(now).catch((error) =>
        setTrouble({
          message: error instanceof Error ? error.message : String(error),
          line: null,
          missing: null,
          showing,
        }),
      );
    }),
  );

  const said = () => {
    const now = trouble();
    if (source.error) return { title: `Couldn't show ${props.file.name}`, body: String(source.error) };
    if (!now) return null;
    const kept = now.showing ? ". The last version that worked is still here" : "";
    if (now.missing) return { title: `${props.file.name} needs “${now.missing}”`, body: `It isn't built in${kept}` };
    return {
      title: `${props.file.name} has an error`,
      body: `${now.line ? `Line ${now.line}: ` : ""}${now.message.replace(/\.$/, "")}${kept}`,
    };
  };

  return (
    <div class="artifact-react">
      <Show when={said()}>
        {(line) => (
          <Strip failed title={line().title} body={line().body}>
            <Show when={trouble()}>
              {(now) => (
                <button
                  type="button"
                  class="strip-button"
                  data-tip="Goes in the message box. Nothing is sent until you do"
                  onClick={() => void executeCommand("session.draft", { text: askAbout(props.file.name, now()) })}
                >
                  {now().missing ? "Ask for another way" : "Send to Claude"}
                </button>
              )}
            </Show>
          </Strip>
        )}
      </Show>
      <div class="artifact-react-page">
        <Page {...props} framed ref={(one) => (frame = one)} />
      </div>
    </div>
  );
}
