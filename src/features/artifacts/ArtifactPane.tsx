import { listen } from "@tauri-apps/api/event";
import { createEffect, createResource, createSignal, Match, on, onCleanup, onMount, Show, Switch } from "solid-js";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { SelectMenu } from "../../ui/SelectMenu";
import { Strip } from "../../ui/Strip";
import { clockTime } from "../session/checkpoints";
import type { SessionPlace } from "../session/feature";
import { ArtifactCompare } from "./ArtifactCompare";
import { Content, Page } from "./ArtifactContent";
import { ArtifactIcon } from "./ArtifactIcon";
import { copyAsPicture, copyText, openInBrowser, saveCopy, type Chosen } from "./copies";
import { CopyMenu, type CopyAction } from "./CopyMenu";
import { folderFor, type ArtifactFile, type ArtifactFolder } from "./artifacts";
import { kindOf } from "./kinds";
import { ReactPage } from "./ReactPage";
import { bringBack, linesChanged, readVersions, versionBefore, versionTitle, type Version } from "./versions";
import "./ArtifactPane.css";

const report = (what: string) => (error: unknown) => console.error(`[artifacts] ${what}`, error);

export function ArtifactPane(_props: PaneProps) {
  const [place, setPlace] = createSignal<SessionPlace | null | undefined>(undefined);
  const refresh = () =>
    executeCommand<SessionPlace | null>("session.place")
      .then(setPlace)
      .catch(() => setPlace(null));
  onMount(() => {
    void refresh();
    const viewed = events.on("session.viewed", () => void refresh());
    onCleanup(() => viewed.dispose());
  });

  return (
    <Switch>
      <Match when={place()?.cwd} keyed>
        {(cwd) => <FolderView folder={folderFor(cwd)} sessionId={place()?.sessionId ?? ""} />}
      </Match>
      <Match when={place() !== undefined}>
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

function FolderView(props: { folder: ArtifactFolder; sessionId: string }) {
  const { folder } = props;
  // Keyed by name: a new save of the same file updates in place, keeping zoom and scroll.
  return (
    <Show when={folder.shown()?.name} keyed fallback={<Empty />}>
      {(_name) => <FileView folder={folder} file={folder.shown()!} sessionId={props.sessionId} />}
    </Show>
  );
}

interface Done {
  title: string;
  body?: string;
  path?: string;
  failed?: boolean;
}

const SAID_MS = 3000;
const FAILED: Record<CopyAction, string> = {
  browser: "Couldn't open it in your browser",
  save: "Couldn't save a copy",
  picture: "Couldn't copy it as a picture",
  text: "Couldn't copy it",
  folder: "Couldn't show it in its folder",
};
const baseName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const folderName = (path: string) => path.split(/[\\/]/).at(-2) || path;

/** How long to wait for a file that is still being written. */
const LOOK_AGAIN_MS = 2500;

function FileView(props: { folder: ArtifactFolder; file: ArtifactFile; sessionId: string }) {
  const { folder } = props;
  const info = kindOf(props.file.name);
  const closed = info.kind === "react" ? `${SANDBOX} ${BUILT_IN}` : SANDBOX;
  const following = () => folder.picked() === null;
  const [reloads, setReloads] = createSignal(0);
  const [looks, setLooks] = createSignal(0);
  const [picked, setPicked] = createSignal<number | null>(null);
  const [comparing, setComparing] = createSignal<{ before: number; after: number } | null>(null);
  const [failed, setFailed] = createSignal<string | null>(null);

  const [read] = createResource(
    () => ({ sessionId: props.sessionId, modified: props.file.modified, looks: looks() }),
    ({ sessionId }) =>
      readVersions(sessionId, folder.cwd, props.file.name).catch((error) => {
        report("could not read the versions")(error);
        return { versions: [], complete: true };
      }),
  );
  onMount(() => {
    const kept = listen("artifacts://kept", () => setLooks((n) => n + 1));
    onCleanup(() => void kept.then((stop) => stop()));
  });
  createEffect(
    on(read, (found) => {
      if (!found || found.complete) return;
      const timer = setTimeout(() => setLooks((n) => n + 1), LOOK_AGAIN_MS);
      onCleanup(() => clearTimeout(timer));
    }),
  );

  const versions = () => read.latest?.versions ?? [];
  const latest = () => versions()[0];
  const viewed = () => versions().find((one) => one.id === picked() && one.id !== latest()?.id);
  const toLatest = () => {
    setComparing(null);
    setPicked(null);
    setFailed(null);
  };
  const restore = async (version: Version) => {
    setFailed(null);
    try {
      await bringBack(props.sessionId, folder.cwd, props.file.name, version.id);
      toLatest();
    } catch (error) {
      setFailed(String(error));
    }
  };
  /** The version on screen with the one before it, or an old one with the latest. */
  const pair = () => {
    const [old, last] = [viewed(), latest()];
    if (!last) return null;
    const before = old ?? versionBefore(versions(), last.id);
    return before ? { before, after: last } : null;
  };

  const [done, setDone] = createSignal<Done | null>(null);
  const chosen = (): Chosen => {
    const old = viewed();
    return { cwd: folder.cwd, name: props.file.name, version: old && { id: old.id, number: old.number } };
  };
  const act = async (action: CopyAction) => {
    setDone(null);
    try {
      if (action === "folder") await revealItemInDir(join(folder.cwd, props.file.name));
      else if (action === "browser") await openInBrowser(chosen());
      else if (action === "save") {
        const path = await saveCopy(chosen());
        if (path) setDone({ title: `Saved ${baseName(path)}`, body: `In ${folderName(path)}`, path });
      } else {
        await (action === "picture" ? copyAsPicture : copyText)(chosen());
        setDone({ title: action === "picture" ? "Copied as a picture" : `Copied ${props.file.name}` });
      }
    } catch (error) {
      const body = error instanceof Error ? error.message : String(error);
      setDone({ title: FAILED[action], body, failed: true });
    }
  };
  createEffect(
    on(done, (now) => {
      if (!now || now.failed || now.path) return;
      const timer = setTimeout(() => setDone(null), SAID_MS);
      onCleanup(() => clearTimeout(timer));
    }),
  );
  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) void act("save");
  };

  const pane = () => (
    <div class="artifact-pane" onKeyDown={onKeyDown}>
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
            <Show when={!viewed()}>
              <span class="artifact-live" aria-hidden="true" />
              <span class="artifact-words">Updates live</span>
            </Show>
          </Show>
        </span>
        <Show when={latest()}>
          {(last) => (
            <span class="artifact-version" classList={{ old: !!viewed() }}>
              <SelectMenu
                label="Version"
                value={String((viewed() ?? last()).id)}
                text={viewed() ? `v${viewed()!.number} of ${last().number}` : `v${last().number} · Latest`}
                below
                options={versions().map((one) => ({
                  value: String(one.id),
                  label: `v${one.number} · ${versionTitle(one)}`,
                  detail: linesChanged(one) ?? undefined,
                  note: one.id === last().id ? "Latest" : clockTime(one.createdAt),
                }))}
                action={
                  pair()
                    ? {
                        label: `Compare v${pair()!.after.number} with v${pair()!.before.number}`,
                        run: () => setComparing({ before: pair()!.before.id, after: pair()!.after.id }),
                      }
                    : undefined
                }
                onSelect={(id) => {
                  setFailed(null);
                  setPicked(Number(id) === last().id ? null : Number(id));
                }}
              />
            </span>
          )}
        </Show>
        <Show when={info.kind === "html" || info.kind === "react"}>
          <span class="artifact-sandbox" tabindex="0" data-tip={closed} aria-label={`Sandboxed. ${closed}`}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 1.8 13 3.6v4c0 3.2-2.2 5.4-5 6.6-2.8-1.2-5-3.4-5-6.6v-4z" />
            </svg>
            <span class="artifact-words">Sandboxed</span>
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
        <CopyMenu name={props.file.name} onPick={(action) => void act(action)} />
      </div>
      <Show when={viewed()}>
        {(version) => (
          <Strip
            title={failed() ? `Couldn't bring back v${version().number}` : `You're looking at v${version().number}`}
            body={failed() ?? `v${latest()!.number} is the latest`}
            failed={!!failed()}
            icon={
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.5 8a5.5 5.5 0 1 0 1.8-4M2.5 2.5v3h3M8 5v3l2 1.2" />
              </svg>
            }
          >
            <button type="button" class="strip-button" onClick={() => void restore(version())}>
              Bring back v{version().number}
            </button>
            <button type="button" class="strip-button quiet" onClick={toLatest}>
              Latest
            </button>
          </Strip>
        )}
      </Show>
      <Show when={done()}>
        {(said) => (
          <Strip
            title={said().title}
            body={said().body}
            failed={said().failed}
            icon={
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            }
            onDismiss={() => setDone(null)}
          >
            <Show when={said().path}>
              {(path) => (
                <button
                  type="button"
                  class="strip-button"
                  onClick={() => void revealItemInDir(path()).catch(report("could not show the copy"))}
                >
                  Show
                </button>
              )}
            </Show>
          </Strip>
        )}
      </Show>
      <div class="artifact-body">
        <Switch fallback={<Content cwd={folder.cwd} file={props.file} version={viewed()?.id} />}>
          <Match when={info.kind === "html"}>
            <Page cwd={folder.cwd} file={props.file} reloads={reloads()} version={viewed()?.id} />
          </Match>
          <Match when={info.kind === "react"}>
            <ReactPage cwd={folder.cwd} file={props.file} reloads={reloads()} version={viewed()?.id} />
          </Match>
        </Switch>
      </div>
    </div>
  );

  return (
    <Show when={comparing()} fallback={pane()}>
      {(both) => (
        <ArtifactCompare
          cwd={folder.cwd}
          file={props.file}
          versions={versions()}
          before={both().before}
          after={both().after}
          onPick={(side, id) => setComparing({ ...both(), [side]: id })}
          onLatest={toLatest}
        />
      )}
    </Show>
  );
}

const BUILT_IN = "React, charts and icons are built in. Other packages aren't loaded.";
const SANDBOX = "Its own scripts run. It can't reach Tenhand, your files, other sites or the network.";
