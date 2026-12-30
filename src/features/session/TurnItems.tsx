import { createEffect, createMemo, For, Show, untrack, type JSX } from "solid-js";
import { SentAttachments } from "./AttachmentTiles";
import type { FileContext } from "./fileChips";
import { blockOf, foldKey } from "./findInChat";
import { MessageTime } from "./Resend";
import { hydrateChips, promptHtml } from "./linkChips";
import { HookLine } from "./HookLine";
import { foldsOf, isBackstage, type Detail } from "./folding";
import { LinkedPrompt } from "./LinkedPrompt";
import { isLinked } from "./linkedText";
import { Markdown, onChipMenu, onLinkClick } from "./Markdown";
import type { TurnItem } from "./messages";
import { NoteLine } from "./NoteLine";
import { PLAN_TOOL } from "./plan";
import { PlanCard } from "./PlanCard";
import type { Attachment } from "./protocol";
import { QuestionCard } from "./QuestionCard";
import { ASK_USER } from "./questions";
import { SubagentCard, SubagentGroup } from "./SubagentCard";
import { isSubagent, startedTogether } from "./subagents";
import { isTaskTool } from "./taskList";
import { Thinking } from "./Thinking";
import { ToolCard, type ToolCall } from "./ToolCard";
import { opensItself } from "./toolFacts";
import { CompactedLine, TookOverLine } from "./WaitLine";

function Prompt(props: { text: string; repo: string | null }) {
  let root!: HTMLParagraphElement;
  createEffect(() => {
    root.innerHTML = promptHtml(props.text, props.repo);
    hydrateChips(root);
  });
  return <p ref={root} onClick={onLinkClick} onContextMenu={onChipMenu} />;
}

export function UserMessage(props: { text: string; attachments?: Attachment[]; repo: string | null; block?: string }) {
  return (
    <>
      <Show when={props.attachments?.length}>
        <SentAttachments attachments={props.attachments!} />
      </Show>
      <Show when={props.text}>
        <div class="message user" data-block={props.block}>
          <Prompt text={props.text} repo={props.repo} />
        </div>
      </Show>
    </>
  );
}

const idOf = (item: TurnItem) => ("id" in item ? item.id : undefined);

export interface TurnItemsProps {
  items: TurnItem[];
  files: FileContext;
  repo: string | null;
  expanded: ReadonlyMap<string, boolean>;
  onToggle(id: string, open: boolean): void;
  onEnlarge(pictureId: string): void;
  onAnswerNow?(tool: ToolCall): void;
  planNumber?(id: string): number;
  /** Set for a session whose subagents can be followed and stopped. */
  sessionId?: string;
  /** How much of the steps shows. Left out for a subagent's own. */
  detail?: Detail;
  turnId?: string;
  /** What stands before one of the steps. */
  mark?: { item: TurnItem; view(): JSX.Element } | null;
  /** How many subagents these steps are inside of. */
  depth?: number;
}

/** What Claude, or a subagent of it, said and did. */
export function TurnItems(props: TurnItemsProps) {
  const groups = createMemo(() => startedTogether(props.items));
  const grouped = createMemo(() => new Set([...groups().values()].flatMap((tools) => tools.map(({ id }) => id))));
  const folds = createMemo(
    () => new Map(foldsOf(props.items, props.detail ?? "normal").map((fold) => [fold.items[0], fold])),
  );
  const folded = createMemo(() => new Set([...folds().values()].flatMap(({ items }) => items)));
  const lineOf = (item: TurnItem) => {
    const fold = folds().get(item);
    return fold?.label ? fold : undefined;
  };
  /** A fold can't be split, so the mark goes above the whole of it. */
  const marked = createMemo(() => {
    const item = props.mark?.item;
    return item && ([...folds().values()].find(({ items }) => items.includes(item))?.items[0] ?? item);
  });
  const plain = () => (props.detail ?? "normal") !== "everything";
  const quiet = () => props.detail !== undefined && props.detail !== "everything";

  const step = (item: TurnItem) => {
    const block = props.depth ? undefined : untrack(() => blockOf(item, props.items.indexOf(item)));
    if (item.kind === "compacted") {
      const open = () => props.expanded.get(item.id) ?? false;
      return <CompactedLine made={item} open={open()} onToggle={() => props.onToggle(item.id, !open())} />;
    }
    if (item.kind === "hook") {
      const open = () => props.expanded.get(item.id) ?? item.result === "stopped";
      return (
        <HookLine
          hook={item}
          all={props.detail === "everything"}
          open={open()}
          onToggle={() => props.onToggle(item.id, !open())}
        />
      );
    }
    if (item.kind === "note") return <NoteLine note={item} all={props.detail === "everything"} />;
    if (item.kind === "tookOver") return <TookOverLine took={item} />;
    if (item.kind === "prompt") {
      return (
        <div class="mid-turn">
          <Show
            when={isLinked(item.text)}
            fallback={<UserMessage text={item.text} attachments={item.attachments} repo={props.repo} block={block} />}
          >
            <LinkedPrompt
              text={item.text}
              block={block}
              own={(text) => <UserMessage text={text} attachments={item.attachments} repo={props.repo} />}
            />
          </Show>
          <span class="meta">
            Read while Claude worked
            <Show when={item.at}>
              {(at) => (
                <>
                  {" "}
                  · <MessageTime at={at()} />
                </>
              )}
            </Show>
          </span>
        </div>
      );
    }
    if (item.kind === "text") return <Markdown text={item.text} repo={props.repo} files={props.files} block={block} />;
    if (item.kind === "tool" && isTaskTool(item.name)) return null;
    if (item.kind === "tool" && item.name === ASK_USER) {
      return (
        <QuestionCard
          tool={item}
          isOpen={(id) => props.expanded.get(id) ?? false}
          onToggle={props.onToggle}
          onAnswerNow={props.onAnswerNow}
        />
      );
    }
    if (isSubagent(item)) {
      return (
        <Show when={grouped().has(item.id)} fallback={<SubagentCard tool={item} around={props} />}>
          <Show when={groups().get(item.id)}>{(tools) => <SubagentGroup tools={tools()} around={props} />}</Show>
        </Show>
      );
    }
    // Thinking stays open while it streams unless the reader closes it.
    const open = () =>
      props.expanded.get(item.id) ??
      (item.kind === "thinking"
        ? item.live
        : item.name !== PLAN_TOOL && (!plain() || !!item.pictures?.length) && opensItself(item));
    const toggle = () => props.onToggle(item.id, !open());
    if (item.kind === "tool" && item.name === PLAN_TOOL) {
      return <PlanCard tool={item} number={props.planNumber?.(item.id) ?? 1} open={open()} onToggle={toggle} />;
    }
    return item.kind === "tool" ? (
      <Show when={!plain() || !isBackstage(item)}>
        <ToolCard
          tool={item}
          plain={plain()}
          files={props.files}
          open={open()}
          onToggle={toggle}
          view={{
            is: (part) => props.expanded.get(`${item.id}/${part}`) ?? false,
            set: (part, on) => props.onToggle(`${item.id}/${part}`, on),
          }}
          onEnlarge={props.onEnlarge}
        />
      </Show>
    ) : (
      <Show when={!quiet() || props.expanded.get(item.id)}>
        <Thinking block={item} open={open()} onToggle={toggle} />
      </Show>
    );
  };

  return (
    <For each={props.items}>
      {(item) => (
        <>
          <Show when={marked() === item}>{props.mark!.view()}</Show>
          <Show when={folded().has(item)} fallback={step(item)}>
            <Show when={lineOf(item)}>
              {(fold) => {
                const id = foldKey(props.turnId ?? "", untrack(fold).id);
                const open = () => props.expanded.get(id) ?? fold().items.some((one) => props.expanded.get(idOf(one)!));
                return (
                  <div class="looked">
                    <button
                      type="button"
                      class="looked-line"
                      aria-expanded={open()}
                      onClick={() => props.onToggle(id, !open())}
                    >
                      {fold().label}
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M6 4l4 4-4 4" />
                      </svg>
                    </button>
                    <Show when={open()}>
                      <div class="looked-steps">
                        <For each={fold().items}>{step}</For>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </Show>
          </Show>
        </>
      )}
    </For>
  );
}
