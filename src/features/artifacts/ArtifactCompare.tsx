import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  untrack,
} from "solid-js";
import { Segmented } from "../../ui/Segmented";
import { SelectMenu } from "../../ui/SelectMenu";
import { clockTime } from "../session/checkpoints";
import { Markdown } from "../session/Markdown";
import { MergeDiff } from "../session/MergeDiff";
import { Content, Page } from "./ArtifactContent";
import { readArtifact, type ArtifactFile } from "./artifacts";
import { kindOf } from "./kinds";
import { changesText, compareTexts, versionTitle, type Compared, type Version } from "./versions";

type Side = "before" | "after";
type View = "pages" | "code";

const VIEWS: { value: View; label: string }[] = [
  { value: "pages", label: "Pages" },
  { value: "code", label: "Code" },
];
const WITHOUT_TEXT = new Set(["image", "pdf"]);
const WITHOUT_PAGES = new Set(["text", "table", "react"]);
const SPLIT_FROM = 760;
const MOST_CODE = 2 * 1024 * 1024;

const caption = (version: Version) =>
  `v${version.number} · ${clockTime(version.createdAt)}, “${versionTitle(version)}”`;

/** What the two pages tell and are asked, whether they are frames or drawn here. */
interface Pages {
  texts(side: Side, texts: string[]): void;
  mark(side: Side, marks: number[]): void;
  go(side: Side, index: number): void;
}

export function ArtifactCompare(props: {
  cwd: string;
  file: ArtifactFile;
  versions: Version[];
  before: number;
  after: number;
  onPick(side: Side, id: number): void;
  onLatest(): void;
}) {
  const info = kindOf(props.file.name);
  const hasPages = !WITHOUT_PAGES.has(info.kind);
  const hasCode = !WITHOUT_TEXT.has(info.kind);
  const [view, setView] = createSignal<View>(hasPages ? "pages" : "code");
  const find = (id: number) => props.versions.find((one) => one.id === id);
  const sides = () => ({ before: find(props.before), after: find(props.after) });
  const latest = () => props.versions[0];

  const pick = (side: Side, shown: Version) => (
    <SelectMenu
      label={side === "before" ? "Earlier version" : "Later version"}
      value={String(shown.id)}
      text={caption(shown)}
      below
      options={props.versions.map((one) => ({
        value: String(one.id),
        label: `v${one.number}`,
        detail: versionTitle(one),
        note: clockTime(one.createdAt),
      }))}
      onSelect={(id) => props.onPick(side, Number(id))}
    />
  );

  return (
    <div class="artifact-pane comparing">
      <div class="artifact-bar" role="toolbar" aria-label="Compare versions">
        <b class="artifact-name">{props.file.name}</b>
        <span class="artifact-status">
          v{sides().before?.number} and v{sides().after?.number}
        </span>
        <span class="artifact-gap" />
        <Show when={hasPages && hasCode}>
          <Segmented label="Compare as" value={view()} options={VIEWS} onChange={setView} />
        </Show>
        <button type="button" class="artifact-latest" onClick={() => props.onLatest()}>
          Go to latest
        </button>
      </div>
      <div class="artifact-captions">
        <Show when={sides().before}>{(shown) => pick("before", shown())}</Show>
        <Show when={sides().after}>{(shown) => pick("after", shown())}</Show>
      </div>
      <Show when={`${props.before} ${props.after} ${view()}`} keyed>
        <Show when={view() === "pages"} fallback={<Code {...props} />}>
          <PagesView {...props} />
        </Show>
      </Show>
      <Show when={latest() && latest().id > props.after && latest().id > props.before}>
        <div class="artifact-foot" role="status">
          <span>There's a newer version now</span>
          <button type="button" class="strip-button" onClick={() => props.onPick("after", latest().id)}>
            Compare with v{latest().number}
          </button>
        </div>
      </Show>
    </div>
  );
}

function PagesView(props: { cwd: string; file: ArtifactFile; before: number; after: number }) {
  const { kind } = kindOf(props.file.name);
  const [texts, setTexts] = createSignal<Partial<Record<Side, string[]>>>({});
  const [at, setAt] = createSignal(-1);
  const compared = createMemo<Compared | null | undefined>(() => {
    const { before, after } = texts();
    return before && after ? compareTexts(before, after) : undefined;
  });
  let pages: Pick<Pages, "mark" | "go"> | undefined;
  const heard = (side: Side, found: string[]) => setTexts((all) => ({ ...all, [side]: found }));
  createEffect(() => pages?.mark("after", compared()?.added ?? []));

  const step = (by: number) => {
    const stops = compared()?.stops ?? [];
    if (!stops.length) return;
    const next = at() < 0 && by < 0 ? stops.length - 1 : (at() + by + stops.length) % stops.length;
    setAt(next);
    pages?.go("before", stops[next].before);
    pages?.go("after", stops[next].after);
  };

  return (
    <>
      <div class="artifact-sides">
        <Switch fallback={<Plain {...props} />}>
          <Match when={kind === "html"}>
            <Frames {...props} texts={heard} ready={(ready) => (pages = ready)} />
          </Match>
          <Match when={kind === "markdown"}>
            <Documents {...props} texts={heard} ready={(ready) => (pages = ready)} />
          </Match>
        </Switch>
      </div>
      <Show when={compared() !== undefined}>
        <div class="artifact-foot" role="status">
          <Show when={compared()} fallback={<span>These are too different to compare as pages</span>}>
            {(found) => (
              <>
                <Show when={found().stops.length}>
                  <button type="button" class="artifact-tool" aria-label="Previous change" onClick={() => step(-1)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 10l4-4 4 4" />
                    </svg>
                  </button>
                  <button type="button" class="artifact-tool" aria-label="Next change" onClick={() => step(1)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 6l4 4 4-4" />
                    </svg>
                  </button>
                </Show>
                <span>
                  {at() >= 0 && at() < found().stops.length
                    ? `Change ${at() + 1} of ${found().stops.length}`
                    : changesText(found().stops.length)}
                </span>
              </>
            )}
          </Show>
        </div>
      </Show>
    </>
  );
}

interface SideProps {
  cwd: string;
  file: ArtifactFile;
  before: number;
  after: number;
}

function Plain(props: SideProps) {
  return (
    <>
      <div class="artifact-side">
        <Content cwd={props.cwd} file={props.file} version={props.before} />
      </div>
      <div class="artifact-side">
        <Content cwd={props.cwd} file={props.file} version={props.after} />
      </div>
    </>
  );
}

const MOST_BLOCKS = 5000;

/** Two closed frames. What they send is only ever read as texts to compare and how far they scrolled. */
function Frames(
  props: SideProps & {
    texts: Pages["texts"];
    ready(pages: Pick<Pages, "mark" | "go">): void;
  },
) {
  const frames: Partial<Record<Side, HTMLIFrameElement>> = {};
  const ask = (side: Side, artifactCompare: object) =>
    frames[side]?.contentWindow?.postMessage({ artifactCompare }, "*");
  props.ready({
    mark: (side, marks) => ask(side, { marks }),
    go: (side, go) => ask(side, { go }),
  });

  const onMessage = ({ source, data }: MessageEvent) => {
    const side = (["before", "after"] as const).find((one) => source && frames[one]?.contentWindow === source);
    const told: unknown = side && (data as { artifactCompare?: unknown } | null)?.artifactCompare;
    if (!side || typeof told !== "object" || !told) return;
    const { texts, scroll } = told as { texts?: unknown; scroll?: unknown };
    if (Array.isArray(texts)) props.texts(side, texts.slice(0, MOST_BLOCKS).map(String));
    if (typeof scroll === "number" && scroll >= 0 && scroll <= 1)
      ask(side === "before" ? "after" : "before", { scroll });
  };
  onMount(() => addEventListener("message", onMessage));
  onCleanup(() => removeEventListener("message", onMessage));

  const side = (one: Side) => (
    <div class="artifact-side">
      <Page
        cwd={props.cwd}
        file={props.file}
        reloads={0}
        version={props[one]}
        comparing
        ref={(frame) => (frames[one] = frame)}
      />
    </div>
  );
  return (
    <>
      {side("before")}
      {side("after")}
    </>
  );
}

const ownText = (element: Element) =>
  [...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent?.trim())
    .filter(Boolean)
    .join(" ");

function Documents(
  props: SideProps & {
    texts: Pages["texts"];
    ready(pages: Pick<Pages, "mark" | "go">): void;
  },
) {
  const hosts = {} as Record<Side, HTMLDivElement>;
  const blocks: Record<Side, Element[]> = { before: [], after: [] };
  let quietUntil = 0;
  props.ready({
    mark(side, marks) {
      const marked = new Set(marks);
      blocks[side].forEach((element, index) => element.classList.toggle("artifact-new", marked.has(index)));
    },
    go(side, index) {
      quietUntil = Date.now() + 300;
      blocks[side][index]?.scrollIntoView({ block: "center" });
    },
  });
  const [documents] = createResource(async () => {
    const read = async (version: number) =>
      new TextDecoder().decode(await readArtifact(props.cwd, props.file.name, version));
    const [before, after] = await Promise.all([read(props.before), read(props.after)]);
    return { before, after };
  });
  const look = (side: Side) => {
    blocks[side] = [...hosts[side].querySelectorAll(".markdown *")].filter(ownText).slice(0, MOST_BLOCKS);
    props.texts(side, blocks[side].map(ownText));
  };
  createEffect(
    on(documents, (read) => {
      if (read) requestAnimationFrame(() => (look("before"), look("after")));
    }),
  );
  const onScroll = (side: Side) => {
    if (Date.now() < quietUntil) return;
    const [from, to] = side === "before" ? [hosts.before, hosts.after] : [hosts.after, hosts.before];
    const room = from.scrollHeight - from.clientHeight;
    quietUntil = Date.now() + 50;
    if (room > 0) to.scrollTop = (from.scrollTop / room) * (to.scrollHeight - to.clientHeight);
  };
  const side = (one: Side) => (
    <div class="artifact-side">
      <div class="artifact-document" ref={(host) => (hosts[one] = host)} onScroll={() => onScroll(one)}>
        <Show when={!documents.error && documents()}>{(read) => <Markdown text={read()[one]} />}</Show>
      </div>
    </div>
  );
  return (
    <Show when={!documents.error} fallback={<p class="artifact-note">{String(documents.error)}</p>}>
      {side("before")}
      {side("after")}
    </Show>
  );
}

function Code(props: SideProps) {
  let host!: HTMLDivElement;
  const [wide, setWide] = createSignal(false);
  onMount(() => {
    const sizes = new ResizeObserver(() => setWide(host.clientWidth >= SPLIT_FROM));
    sizes.observe(host);
    onCleanup(() => sizes.disconnect());
  });
  const [read] = createResource(async () => {
    const [before, after] = await Promise.all(
      [props.before, props.after].map((version) => readArtifact(props.cwd, props.file.name, version)),
    );
    if (before.byteLength > MOST_CODE || after.byteLength > MOST_CODE)
      throw new Error("These versions are too big to compare here.");
    const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);
    return { before: text(before), after: text(after) };
  });
  return (
    <div class="artifact-code" ref={host}>
      <Show when={!read.error} fallback={<p class="artifact-note">{(read.error as Error).message ?? read.error}</p>}>
        <Show when={read()}>
          {(both) => (
            <Show
              when={both().before !== both().after}
              fallback={<p class="artifact-note">These two versions are the same.</p>}
            >
              <Show when={wide() ? "split" : "unified"} keyed>
                {(layout) => (
                  <MergeDiff
                    path={untrack(() => props.file.name)}
                    before={both().before}
                    after={both().after}
                    layout={layout as "split" | "unified"}
                    beforeLabel=""
                    afterLabel=""
                    threads={[]}
                    showThread={() => null}
                    onComment={() => {}}
                  />
                )}
              </Show>
            </Show>
          )}
        </Show>
      </Show>
    </div>
  );
}
