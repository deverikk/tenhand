import { createEffect, createResource, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Markdown } from "../session/Markdown";
import { ArtifactIcon } from "./ArtifactIcon";
import { pageUrl, readArtifact, type ArtifactFile } from "./artifacts";
import { findCharset } from "./csv";
import { isKnownText, kindOf } from "./kinds";
import { TableView } from "./TableView";

/**
 * An HTML artifact on its own origin, sandboxed without same-origin. The server's policy blocks the
 * network and frames, and the app's frame-src keeps it from navigating anywhere else.
 */
export function Page(props: {
  cwd: string;
  file: ArtifactFile;
  reloads: number;
  version?: number;
  comparing?: boolean;
  /** Its content is handed over and not loaded, so a new save doesn't load it again. */
  framed?: boolean;
  ref?(frame: HTMLIFrameElement): void;
}) {
  const [base] = createResource(
    () => props.file.name,
    (name) => pageUrl(props.cwd, name),
  );
  // A query that changes with each save or Reload makes the frame load the page again.
  const query = () =>
    [
      props.framed
        ? `v=${props.reloads}`
        : props.version === undefined
          ? `v=${props.file.modified}-${props.reloads}`
          : `version=${props.version}`,
      ...(props.version === undefined ? [] : [`v=${props.reloads}`]),
      ...(props.comparing ? ["compare"] : []),
    ].join("&");
  const src = () => (base() ? `${base()}?${query()}` : undefined);
  return (
    <Show
      when={!base.error}
      fallback={
        <EmptyState
          class="artifact-empty failed"
          icon={<ArtifactIcon />}
          title={`Couldn't show ${props.file.name}`}
          body={String(base.error)}
        />
      }
    >
      <Show when={src()}>
        <iframe
          class="artifact-page"
          ref={(frame) => props.ref?.(frame)}
          src={src()}
          title={props.file.name}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
        />
      </Show>
    </Show>
  );
}

type Loaded = { text: string } | { url: string } | { bytes: ArrayBuffer };

/** More plain text than this makes the pane slow. */
const MOST_TEXT = 1024 * 1024;

export function Content(props: { cwd: string; file: ArtifactFile; version?: number }) {
  const info = kindOf(props.file.name);
  const [failed, setFailed] = createSignal<string | null>(null);
  // Re-read whenever the file changes on disk, so the pane follows Claude's edits.
  const [loaded] = createResource(
    () => props.version ?? `disk ${props.file.modified}`,
    async (): Promise<Loaded> => {
      setFailed(null);
      const bytes = await readArtifact(props.cwd, props.file.name, props.version);
      if (info.kind === "table") return { bytes };
      if (info.kind === "markdown" || info.kind === "diagram" || info.kind === "text")
        return { text: new TextDecoder().decode(bytes) };
      return { url: URL.createObjectURL(new Blob([bytes], { type: info.mime })) };
    },
  );
  createEffect(
    on(loaded, (_, previous) => {
      if (previous && "url" in previous) URL.revokeObjectURL(previous.url);
    }),
  );
  onCleanup(() => {
    const last = loaded.latest;
    if (last && "url" in last) URL.revokeObjectURL(last.url);
  });

  const error = () => failed() ?? (loaded.error ? String(loaded.error) : null);
  const text = () => {
    const value = loaded.latest;
    return value && "text" in value ? value.text : "";
  };
  const bytes = () => {
    const value = loaded.latest;
    return value && "bytes" in value ? value.bytes : new ArrayBuffer(0);
  };
  const [asText, setAsText] = createSignal(false);
  const url = () => {
    const value = loaded.latest;
    return value && "url" in value ? value.url : "";
  };

  return (
    <Show
      when={!error()}
      fallback={
        <EmptyState
          class="artifact-empty failed"
          icon={<ArtifactIcon />}
          title={`Couldn't show ${props.file.name}`}
          body={error() ?? ""}
        />
      }
    >
      <Show when={loaded.latest}>
        <Switch>
          <Match when={info.kind === "markdown"}>
            <div class="artifact-document">
              <Markdown text={text()} />
            </div>
          </Match>
          <Match when={info.kind === "diagram"}>
            <div class="artifact-document">
              <Markdown text={`\`\`\`\`mermaid\n${text()}\n\`\`\`\``} />
            </div>
          </Match>
          <Match when={info.kind === "svg"}>
            <Zoomable url={url()} name={props.file.name} onError={() => setFailed("The SVG couldn't be drawn.")} />
          </Match>
          <Match when={info.kind === "image"}>
            <FitImage url={url()} name={props.file.name} onError={() => setFailed("The image couldn't be read.")} />
          </Match>
          <Match when={info.kind === "pdf"}>
            <iframe class="artifact-pdf" src={url()} title={props.file.name} />
          </Match>
          <Match when={info.kind === "table" && !asText()}>
            <TableView bytes={bytes()} name={props.file.name} onText={() => setAsText(true)} />
          </Match>
          <Match when={info.kind === "table"}>
            <div class="artifact-text">
              <p class="artifact-note">
                <Show when={bytes().byteLength > MOST_TEXT}>Only the start of this file. </Show>
                <button type="button" class="strip-button" onClick={() => setAsText(false)}>
                  Show as a table
                </button>
              </p>
              <pre>{new TextDecoder(findCharset(new Uint8Array(bytes()))).decode(bytes().slice(0, MOST_TEXT))}</pre>
            </div>
          </Match>
          <Match when={info.kind === "text"}>
            <div class="artifact-text">
              <Show when={!isKnownText(props.file.name)}>
                <p class="artifact-note">Tenhand can't draw {info.label} files yet, so this is the plain text.</p>
              </Show>
              <pre>{text()}</pre>
            </div>
          </Match>
        </Switch>
      </Show>
    </Show>
  );
}

/** An SVG drawn as a picture, so its scripts never run, with wheel zoom and drag to pan. */
function Zoomable(props: { url: string; name: string; onError(): void }) {
  const [view, setView] = createSignal({ scale: 1, x: 0, y: 0 });
  let drag: { x: number; y: number } | null = null;

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const px = e.clientX - box.left - box.width / 2;
    const py = e.clientY - box.top - box.height / 2;
    setView(({ scale, x, y }) => {
      const next = Math.min(16, Math.max(0.1, scale * Math.exp(-e.deltaY * 0.0015)));
      const k = next / scale;
      return { scale: next, x: px - (px - x) * k, y: py - (py - y) * k };
    });
  };

  return (
    <div
      class="artifact-canvas"
      onWheel={wheel}
      onPointerDown={(e) => {
        drag = { x: e.clientX, y: e.clientY };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag = { x: e.clientX, y: e.clientY };
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }}
      onPointerUp={() => (drag = null)}
      onDblClick={() => setView({ scale: 1, x: 0, y: 0 })}
    >
      <img
        src={props.url}
        alt={props.name}
        draggable={false}
        onError={() => props.onError()}
        style={{ transform: `translate(${view().x}px, ${view().y}px) scale(${view().scale})` }}
      />
      <Show when={view().scale !== 1}>
        <span class="artifact-zoom">{Math.round(view().scale * 100)}%</span>
      </Show>
    </div>
  );
}

/** Fits the pane; a click shows it at its real size. */
function FitImage(props: { url: string; name: string; onError(): void }) {
  const [actual, setActual] = createSignal(false);
  return (
    <div class="artifact-image" classList={{ actual: actual() }} onClick={() => setActual(!actual())}>
      <img src={props.url} alt={props.name} draggable={false} onError={() => props.onError()} />
    </div>
  );
}
