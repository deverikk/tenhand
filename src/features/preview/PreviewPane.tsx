import { createEffect, createSignal, Match, on, onCleanup, onMount, Show, Switch, type JSX } from "solid-js";
import { openUrl } from "@tauri-apps/plugin-opener";
import { activePage, events, executeCommand, type PaneProps } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { SelectMenu, type SelectOption } from "../../ui/SelectMenu";
import { RunRow } from "../runCommands";
import { SessionMenu, type MenuAction } from "../session/SessionMenu";
import type { SessionPlace } from "../session/feature";
import { DEVICES, frame, isLocal, resolveAddress } from "./address";
import { unusual, USUAL } from "./look";
import { LookSettings } from "./LookSettings";
import {
  driving,
  overlayOpen,
  previewFor,
  takeBack,
  screenScale,
  takeWanted,
  wantRequests,
  type Bounds,
  type PreviewAction,
  type SessionPreview,
} from "./previews";
import { startDrawing, sendDrawing } from "./draw";
import { DrawBar, DrawSheet } from "./DrawSheet";
import { pick } from "./pick";
import { previewSettings } from "./reload";
import { RELOAD_LABELS, RELOADS } from "./reloading";
import { NewProblems, ProblemsButton, ProblemsPanel } from "./ProblemsPanel";
import "./PreviewPane.css";

export function PreviewIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" />
      <path d="M2.5 8h11M8 2.25c1.7 1.7 2.4 3.6 2.4 5.75S9.7 12.05 8 13.75C6.3 12.05 5.6 10.15 5.6 8S6.3 3.95 8 2.25z" />
    </svg>
  );
}

export function PreviewPane(_props: PaneProps) {
  const [place, setPlace] = createSignal<SessionPlace | null | undefined>(undefined);
  const refresh = () =>
    executeCommand<SessionPlace | null>("session.place")
      .then((next) => setPlace((previous) => (previous?.sessionId === next?.sessionId ? previous : next)))
      .catch(() => setPlace(null));
  onMount(() => {
    void refresh();
    const viewed = events.on("session.viewed", () => void refresh());
    onCleanup(() => viewed.dispose());
  });

  return (
    <Switch>
      <Match when={place()} keyed>
        {(current) => <SessionPreviewView place={current} />}
      </Match>
      <Match when={place() === null}>
        <EmptyState
          class="preview-empty"
          icon={<PreviewIcon />}
          title="No session open"
          body="Open a session, and its preview shows the dev server running in its worktree."
        />
      </Match>
    </Switch>
  );
}

const split = (url: string) => {
  if (!URL.canParse(url)) return { origin: url, rest: "" };
  const parsed = new URL(url);
  return {
    origin: parsed.host,
    rest: `${parsed.pathname === "/" ? "" : parsed.pathname}${parsed.search}${parsed.hash}`,
  };
};

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5];
const NO_PAGE = "No page is open";
const RETRY_MS = 2000;
const WAKE_CHIP_MS = 200;
const BANNER_PX = 30;
const FRAME_PX = 2;
const report = (error: unknown) => console.error("[preview] could not open the browser", error);

function Tool(props: { label: string; disabled?: boolean; pressed?: boolean; onClick(): void; children: JSX.Element }) {
  return (
    <button
      type="button"
      class="preview-tool"
      aria-label={props.label}
      data-tip={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {props.children}
      </svg>
    </button>
  );
}

const OutsideIcon = () => (
  <svg viewBox="0 0 16 16">
    <path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" />
  </svg>
);
const CodeIcon = () => (
  <svg viewBox="0 0 16 16">
    <path d="M5.5 5 2.5 8l3 3M10.5 5l3 3-3 3M9 3.5 7 12.5" />
  </svg>
);

function MoreMenu(props: { actions: MenuAction[] }) {
  const [at, setAt] = createSignal<{ x: number; y: number } | null>(null);
  let trigger!: HTMLButtonElement;
  return (
    <>
      <button
        type="button"
        class="preview-tool"
        ref={trigger}
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={!!at()}
        data-tip="More"
        onClick={() => {
          if (at()) return setAt(null);
          const box = trigger.getBoundingClientRect();
          setAt({ x: box.right, y: box.bottom + 4 });
        }}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 8h.01M8 8h.01M12 8h.01" stroke-width="2" />
        </svg>
      </button>
      <Show when={at()} keyed>
        {(place) => (
          <SessionMenu
            label="More"
            at={place}
            trigger={trigger}
            actions={props.actions}
            onClose={(refocus) => {
              setAt(null);
              if (refocus) trigger.focus();
            }}
          />
        )}
      </Show>
    </>
  );
}

function PickHint() {
  return (
    <div class="preview-address preview-hint" role="status">
      Click a part of the page. Esc leaves
    </div>
  );
}

function AddressBar(props: { preview: SessionPreview; url: string; onOpen(url: string): void }) {
  const [editing, setEditing] = createSignal(false);
  const [invalid, setInvalid] = createSignal(false);
  let input: HTMLInputElement | undefined;

  const start = () => {
    setEditing(true);
    queueMicrotask(() => input?.select());
  };
  const commit = () => {
    const next = resolveAddress(input?.value ?? "", props.url);
    if (!next) {
      setInvalid(true);
      return;
    }
    setEditing(false);
    props.onOpen(next);
  };

  return (
    <div
      class="preview-address"
      classList={{ loading: props.preview.loading(), editing: editing(), invalid: invalid() }}
      onClick={() => !editing() && start()}
    >
      <PreviewIcon />
      <Show
        when={editing()}
        fallback={
          <>
            <span class="preview-url" title={props.url}>
              <span class="preview-origin">{split(props.url).origin}</span>
              {split(props.url).rest}
            </span>
            <Show when={!isLocal(props.url)}>
              <span class="preview-foreign">Not your dev server</span>
            </Show>
          </>
        }
      >
        <input
          ref={input}
          class="preview-input"
          aria-label="Address"
          value={props.url}
          spellcheck={false}
          onInput={() => setInvalid(false)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(false);
            }
          }}
        />
      </Show>
    </div>
  );
}

function SizeMenu(props: { preview: SessionPreview; page: { width: number; height: number } }) {
  const { preview } = props;
  const options = (): SelectOption<string>[] => [
    ...DEVICES.map((device) => ({
      value: device.id,
      label: device.label,
      detail: device.id === "responsive" ? "Fits the pane" : `${device.width} × ${device.height}`,
    })),
    { value: "rotate", label: preview.rotated() ? "Rotate back" : "Rotate" },
    ...ZOOMS.map((zoom) => ({ value: `zoom:${zoom}`, label: `${Math.round(zoom * 100)}%`, extra: true })),
  ];
  const text = () =>
    [
      `${preview.device().label} · ${props.page.width} × ${props.page.height}`,
      preview.zoom() !== 1 ? `${Math.round(preview.zoom() * 100)}%` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <span class="preview-size">
      <SelectMenu
        label="Size"
        value={preview.device().id}
        text={text()}
        below
        moreLabel="Zoom"
        options={options()}
        footer={<LookSettings preview={preview} />}
        onSelect={(value) => {
          if (value === "rotate") preview.setRotated(!preview.rotated());
          else if (value.startsWith("zoom:")) preview.setZoom(Number(value.slice(5)));
          else {
            const device = DEVICES.find((d) => d.id === value);
            if (device) preview.setDevice(device);
          }
        }}
      />
    </span>
  );
}

function SessionPreviewView(props: { place: SessionPlace }) {
  const preview = previewFor(props.place.sessionId);
  const home = props.place.port ? `http://localhost:${props.place.port}/` : null;
  const asked = takeWanted(props.place.sessionId);
  const [target, setTarget] = createSignal(asked ?? preview.url() ?? home);
  const [page, setPage] = createSignal({ width: 0, height: 0 });
  const [box, setBox] = createSignal({ left: 0, top: 0, width: 0, height: 0 });
  const [slowWake, setSlowWake] = createSignal(false);
  // Set when an address is asked for, so it loads even if the page is already on it.
  let force = asked !== undefined;
  let host!: HTMLDivElement;
  let sheet: SVGSVGElement | undefined;
  const drivingHere = () => (driving()?.sessionId === props.place.sessionId ? driving() : null);

  const bounds = (): Bounds | null => {
    // A page such as Settings covers the panes without unmounting them.
    if (!host.isConnected || overlayOpen() || activePage.get() !== null) return null;
    const full = host.getBoundingClientRect();
    // While Claude drives, the page steps in to leave room for the banner and the brass frame.
    const inset = drivingHere() ? { top: BANNER_PX, side: FRAME_PX } : { top: 0, side: 0 };
    const rect = {
      left: full.left + inset.side,
      top: full.top + inset.top,
      width: full.width - inset.side * 2,
      height: full.height - inset.top - inset.side,
    };
    if (rect.width < 1 || rect.height < 1) return null;
    const shown = frame(preview.device(), preview.rotated(), rect.width, rect.height);
    setPage(shown.page);
    setBox({ left: inset.side + shown.left, top: inset.top + shown.top, width: shown.width, height: shown.height });
    // The page lays out in the app's own CSS pixels, at its real size even when shrunk to fit.
    const appZoom = window.devicePixelRatio / screenScale();
    preview.emulate(appZoom * shown.scale * preview.zoom(), preview.device().phone);
    if (preview.drawing()) return null;
    // The native webview is placed in physical pixels, which also covers the app's own zoom.
    const scale = window.devicePixelRatio;
    return {
      x: Math.round((rect.left + shown.left) * scale),
      y: Math.round((rect.top + shown.top) * scale),
      width: Math.round(shown.width * scale),
      height: Math.round(shown.height * scale),
    };
  };

  const sync = () => {
    const url = target();
    if (!url) return;
    const where = bounds();
    if (force || preview.requested() === null) {
      if (!where) return;
      force = false;
      preview.open(url, where);
    } else preview.place(preview.blocked() || preview.failed() ? null : where);
  };

  const go = (url: string) => {
    force = true;
    setTarget(url);
    sync();
  };

  createEffect(
    on(wantRequests, () => {
      const url = takeWanted(props.place.sessionId);
      if (url) go(url);
    }),
  );
  createEffect(
    on(
      [
        overlayOpen,
        preview.blocked,
        preview.failed,
        activePage.get,
        preview.device,
        preview.rotated,
        preview.zoom,
        screenScale,
        drivingHere,
        preview.drawing,
      ],
      () => sync(),
    ),
  );
  // A quick wake shows nothing; a slow one says so.
  createEffect(() => {
    if (!preview.waking()) return setSlowWake(false);
    const slow = setTimeout(() => setSlowWake(true), WAKE_CHIP_MS);
    onCleanup(() => clearTimeout(slow));
  });
  // Keeps trying an address nothing answered at, so the page shows up once the server starts.
  createEffect(() => {
    if (!preview.failed()) return;
    const retry = setInterval(() => preview.act("reload"), RETRY_MS);
    onCleanup(() => clearInterval(retry));
  });

  onMount(() => {
    const observer = new ResizeObserver(() => sync());
    observer.observe(host);
    window.addEventListener("resize", sync);
    onCleanup(() => {
      observer.disconnect();
      window.removeEventListener("resize", sync);
      preview.hide();
    });
  });

  const shown = () => preview.url() ?? target();
  const canPoint = () => preview.url() !== null && !preview.loading() && !preview.failed() && !preview.blocked();
  const openOutside = () => {
    const url = shown();
    if (url) void openUrl(url).catch(report);
  };
  const act = (action: PreviewAction) => preview.act(action);

  return (
    <div class="preview-pane" classList={{ driving: drivingHere() !== null }}>
      <div class="preview-bar" role="toolbar" aria-label="Preview">
        <Show
          when={preview.drawing()}
          fallback={
            <>
              <Tool label="Back" disabled={!preview.canGoBack()} onClick={() => act("back")}>
                <path d="M9.5 3.5 5 8l4.5 4.5" />
              </Tool>
              <Tool label="Forward" disabled={!preview.canGoForward()} onClick={() => act("forward")}>
                <path d="M6.5 3.5 11 8l-4.5 4.5" />
              </Tool>
              <Show
                when={preview.loading()}
                fallback={
                  <Tool label="Reload" disabled={!preview.url()} onClick={() => act("reload")}>
                    <path d="M12.75 8A4.75 4.75 0 1 1 11.3 4.6M12.5 2.5v2.75H9.75" />
                  </Tool>
                }
              >
                <Tool label="Stop" onClick={() => act("stop")}>
                  <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                </Tool>
              </Show>
              <Show when={!preview.picking()} fallback={<PickHint />}>
                <Show when={shown()} fallback={<div class="preview-address" />}>
                  {(url) => <AddressBar preview={preview} url={url()} onOpen={go} />}
                </Show>
              </Show>
              <Tool
                label={preview.picking() ? "Stop picking" : "Pick a part of the page. Shift picks several"}
                pressed={preview.picking()}
                disabled={!canPoint() && !preview.picking()}
                onClick={() => (preview.picking() ? preview.stopPick() : pick(props.place.sessionId, preview))}
              >
                <path d="M6.5 6.5l7 2.5-3 1.5-1.5 3zM2.5 5V3.5a1 1 0 0 1 1-1H5M8 2.5h1.5M2.5 8v1.5M11.5 2.5h1a1 1 0 0 1 1 1v1M5 13.5H3.5a1 1 0 0 1-1-1v-1" />
              </Tool>
              <Show when={!preview.picking()}>
                <Tool
                  label="Draw on a picture of the page"
                  disabled={!canPoint()}
                  onClick={() => void startDrawing(props.place.sessionId, preview)}
                >
                  <path d="M3 13l.7-2.8 7-7a1.4 1.4 0 0 1 2.1 2.1l-7 7zM9.5 4.5l2 2" />
                </Tool>
                <ProblemsButton problems={preview.problems} />
                <Show when={unusual(preview.look())}>
                  {(text) => (
                    <button
                      type="button"
                      class="preview-unusual"
                      aria-label={`${text()}. Show the page as usual`}
                      data-tip="Show the page as usual"
                      onClick={() => preview.setLook(USUAL)}
                    >
                      <span>{text()}</span>
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                      </svg>
                    </button>
                  )}
                </Show>
                <SizeMenu preview={preview} page={page()} />
              </Show>
              <MoreMenu
                actions={[
                  {
                    label: "Open in your browser",
                    icon: <OutsideIcon />,
                    disabledReason: shown() ? undefined : NO_PAGE,
                    run: openOutside,
                  },
                  {
                    label: "DevTools",
                    icon: <CodeIcon />,
                    disabledReason: preview.url() ? undefined : NO_PAGE,
                    run: () => act("devtools"),
                  },
                  ...RELOADS.map((reload, index) => ({
                    label: RELOAD_LABELS[reload],
                    heading: index === 0 ? "Reload after an edit, if the page doesn't itself" : undefined,
                    checked: previewSettings.value().reload === reload,
                    run: () => previewSettings.update({ reload }),
                  })),
                ]}
              />
            </>
          }
        >
          {(drawing) => (
            <DrawBar
              drawing={drawing()}
              onCancel={() => preview.setDrawing(null)}
              onDone={() => sheet && void sendDrawing(props.place.sessionId, preview, drawing(), sheet)}
            />
          )}
        </Show>
      </div>
      <div class="preview-host" ref={host}>
        <Show when={drivingHere()}>
          {(now) => (
            <div class="preview-driving" role="status">
              <span class="preview-driving-text">
                <b>Claude is using this preview</b> · {now().label}
              </span>
              <button type="button" onClick={() => takeBack(props.place.sessionId)}>
                Take back control
              </button>
            </div>
          )}
        </Show>
        <Show when={preview.waking() && preview.snapshot()}>
          {(shot) => (
            <img
              class="preview-snapshot"
              src={shot()}
              alt=""
              style={{
                left: `${box().left}px`,
                top: `${box().top}px`,
                width: `${box().width}px`,
                height: `${box().height}px`,
              }}
            />
          )}
        </Show>
        <Show when={preview.drawing()} keyed>
          {(drawing) => (
            <DrawSheet
              drawing={drawing}
              size={box()}
              sheetRef={(el) => (sheet = el)}
              onCancel={() => preview.setDrawing(null)}
            />
          )}
        </Show>
        <Show when={slowWake()}>
          <span class="preview-waking" role="status">
            Waking
          </span>
        </Show>
        <Switch>
          <Match when={preview.blocked()}>
            {(url) => (
              <EmptyState
                class="preview-empty"
                icon={<PreviewIcon />}
                title="This address can't open here"
                body={`${url()} is Tenhand's own address or not a web page, so the preview won't load it.`}
              />
            )}
          </Match>
          <Match when={preview.failed() && preview.look().speed === "offline"}>
            <EmptyState
              class="preview-empty"
              icon={<PreviewIcon />}
              title="This preview is offline"
              body="You chose Offline in the Size menu, so the page can't be loaded again."
              action={
                <button
                  type="button"
                  class="empty-state-button"
                  onClick={() => {
                    preview.setLook({ speed: "full" });
                    act("reload");
                  }}
                >
                  Back to full speed
                </button>
              }
            />
          </Match>
          <Match when={preview.failed()}>
            {(url) => (
              <EmptyState
                class="preview-empty"
                icon={<PreviewIcon />}
                title={`Can't reach ${split(url()).origin}`}
                body={
                  isLocal(url())
                    ? "Nothing is running at this address yet. Start the dev server, and the preview loads it by itself."
                    : "Nothing answered at this address. Check it, then try again."
                }
                action={
                  <>
                    <Show when={isLocal(url())}>
                      <RunRow place={props.place} />
                    </Show>
                    <button type="button" class="empty-state-button" onClick={() => act("reload")}>
                      Try again
                    </button>
                  </>
                }
              />
            )}
          </Match>
          <Match when={!target()}>
            <EmptyState
              class="preview-empty"
              icon={<PreviewIcon />}
              title="No dev server yet"
              body="Start the dev server in the terminal, then choose Open preview next to its address."
              action={<RunRow place={props.place} />}
            />
          </Match>
        </Switch>
      </div>
      <div class="preview-under">
        <NewProblems sessionId={props.place.sessionId} problems={preview.problems} />
        <Show when={preview.problems.open()}>
          <ProblemsPanel sessionId={props.place.sessionId} problems={preview.problems} />
        </Show>
      </div>
    </div>
  );
}
