import { createEffect, createResource, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { SelectMenu } from "../../ui/SelectMenu";
import { Markdown } from "../session/Markdown";
import type { SessionPlace } from "../session/feature";
import { folderFor, pageUrl, readArtifact, type ArtifactFile, type ArtifactFolder } from "./artifacts";
import { isKnownText, kindOf } from "./kinds";
import "./ArtifactPane.css";

export function ArtifactIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.5h5l3 3v8H4z" />
      <path d="M9 2.5v3h3M6.5 9.5h3M6.5 11.5h2" />
    </svg>
  );
}

const report = (what: string) => (error: unknown) => console.error(`[artifacts] ${what}`, error);

export function ArtifactPane(_props: PaneProps) {
  const [cwd, setCwd] = createSignal<string | null | undefined>(undefined);
  const refresh = () =>
    executeCommand<SessionPlace | null>("session.place")
      .then((place) => setCwd(place?.cwd ?? null))
      .catch(() => setCwd(null));
  onMount(() => {
    void refresh();
    const viewed = events.on("session.viewed", () => void refresh());
    onCleanup(() => viewed.dispose());
  });

  return (
    <Switch>
      <Match when={cwd()} keyed>
        {(folder) => <FolderView folder={folderFor(folder)} />}
      </Match>
      <Match when={cwd() === null}>
        <Empty />
      </Match>
    </Switch>
  );
}

function Empty() {
  return (
    <EmptyState
      class="artifact-empty"
      icon={<ArtifactIcon />}
      title="No artifacts yet"
      body="When Claude shows a page, picture or document, it opens here. Files saved to .artifacts/ show up too."
    />
  );
}

const join = (cwd: string, name: string) => `${cwd.replace(/[\\/]+$/, "")}\\.artifacts\\${name}`;

function FolderView(props: { folder: ArtifactFolder }) {
  const { folder } = props;
  // Keyed by name: a new save of the same file updates in place, keeping zoom and scroll.
  return (
    <Show when={folder.shown()?.name} keyed fallback={<Empty />}>
      {(_name) => <FileView folder={folder} file={folder.shown()!} />}
    </Show>
  );
}

function FileView(props: { folder: ArtifactFolder; file: ArtifactFile }) {
  const { folder } = props;
  const info = kindOf(props.file.name);
  const following = () => folder.picked() === null;
  const [reloads, setReloads] = createSignal(0);

  return (
    <div class="artifact-pane">
      <div class="artifact-bar" role="toolbar" aria-label="Artifact">
        <span class="artifact-kind">{info.label}</span>
        <span class="artifact-file">
          <SelectMenu
            label="Artifact"
            value={props.file.name}
            text={props.file.name}
            below
            options={folder
              .files()
              .map((file) => ({ value: file.name, label: file.name, detail: kindOf(file.name).label }))}
            onSelect={(name) => folder.pick(name === folder.files()[0]?.name ? null : name)}
          />
        </span>
        <span class="artifact-status" classList={{ old: !following() }}>
          <Show
            when={following()}
            fallback={
              <button type="button" class="artifact-latest" onClick={() => folder.pick(null)}>
                Go to latest
              </button>
            }
          >
            <span class="artifact-live" aria-hidden="true" />
            Updates live
          </Show>
        </span>
        <Show when={info.kind === "html"}>
          <span class="artifact-sandbox" tabindex="0" data-tip={SANDBOX} aria-label={`Sandboxed. ${SANDBOX}`}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 1.8 13 3.6v4c0 3.2-2.2 5.4-5 6.6-2.8-1.2-5-3.4-5-6.6v-4z" />
            </svg>
            Sandboxed
          </span>
          <button
            type="button"
            class="artifact-tool"
            aria-label="Reload"
            data-tip="Reload"
            onClick={() => setReloads((n) => n + 1)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M12.75 8A4.75 4.75 0 1 1 11.3 4.6M12.5 2.5v2.75H9.75" />
            </svg>
          </button>
        </Show>
        <button
          type="button"
          class="artifact-tool"
          aria-label="Show in folder"
          data-tip="Show in folder"
          onClick={() =>
            void revealItemInDir(join(folder.cwd, props.file.name)).catch(report("could not show the file"))
          }
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
          </svg>
        </button>
      </div>
      <div class="artifact-body">
        <Show when={info.kind === "html"} fallback={<Content cwd={folder.cwd} file={props.file} />}>
          <Page cwd={folder.cwd} file={props.file} reloads={reloads()} />
        </Show>
      </div>
    </div>
  );
}

const SANDBOX = "Its own scripts run. It can't reach Tenhand, your files, other sites or the network.";

/**
 * An HTML artifact on its own origin, sandboxed without same-origin. The server's policy blocks the
 * network and frames, and the app's frame-src keeps it from navigating anywhere else.
 */
function Page(props: { cwd: string; file: ArtifactFile; reloads: number }) {
  const [base] = createResource(
    () => props.file.name,
    (name) => pageUrl(props.cwd, name),
  );
  // A query that changes with each save or Reload makes the frame load the page again.
  const src = () => (base() ? `${base()}?v=${props.file.modified}-${props.reloads}` : undefined);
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
          src={src()}
          title={props.file.name}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
        />
      </Show>
    </Show>
  );
}

type Loaded = { text: string } | { url: string };

function Content(props: { cwd: string; file: ArtifactFile }) {
  const info = kindOf(props.file.name);
  const [failed, setFailed] = createSignal<string | null>(null);
  // Re-read whenever the file changes on disk, so the pane follows Claude's edits.
  const [loaded] = createResource(
    () => props.file.modified,
    async (): Promise<Loaded> => {
      setFailed(null);
      const bytes = await readArtifact(props.cwd, props.file.name);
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
