import { createEffect, createMemo, For, Show, untrack } from "solid-js";
import { SentAttachments } from "./AttachmentTiles";
import type { FileContext } from "./fileChips";
import { blockOf } from "./findInChat";
import { MessageTime } from "./Resend";
import { hydrateChips, promptHtml } from "./linkChips";
import { HookLine } from "./HookLine";
import { lookingLabel, lookingRuns } from "./looking";
import { Markdown, onChipMenu, onLinkClick } from "./Markdown";
import type { TurnItem } from "./messages";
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
  /** How many subagents these steps are inside of. */
  depth?: number;
}

/** What Claude, or a subagent of it, said and did. */
export function TurnItems(props: TurnItemsProps) {
  const groups = createMemo(() => startedTogether(props.items));
  const grouped = createMemo(() => new Set([...groups().values()].flatMap((tools) => tools.map(({ id }) => id))));
  const runs = createMemo(() => lookingRuns(props.items));
  const folded = createMemo(() => new Set([...runs().values()].flat().map(idOf)));

  const step = (item: TurnItem) => {
    const block = props.depth ? undefined : untrack(() => blockOf(item, props.items.indexOf(item)));
    if (item.kind === "compacted") {
      const open = () => props.expanded.get(item.id) ?? false;
      return <CompactedLine made={item} open={open()} onToggle={() => props.onToggle(item.id, !open())} />;
    }
    if (item.kind === "hook") {
      const open = () => props.expanded.get(item.id) ?? item.result === "stopped";
      return <HookLine hook={item} open={open()} onToggle={() => props.onToggle(item.id, !open())} />;
    }
    if (item.kind === "tookOver") return <TookOverLine took={item} />;
    if (item.kind === "prompt") {
      return (
        <div class="mid-turn">
          <UserMessage text={item.text} attachments={item.attachments} repo={props.repo} block={block} />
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
      (item.kind === "thinking" ? item.live : item.name !== PLAN_TOOL && opensItself(item));
    const toggle = () => props.onToggle(item.id, !open());
    if (item.kind === "tool" && item.name === PLAN_TOOL) {
      return <PlanCard tool={item} number={props.planNumber?.(item.id) ?? 1} open={open()} onToggle={toggle} />;
    }
    return item.kind === "tool" ? (
      <ToolCard
        tool={item}
        files={props.files}
        open={open()}
        onToggle={toggle}
        view={{
          is: (part) => props.expanded.get(`${item.id}/${part}`) ?? false,
          set: (part, on) => props.onToggle(`${item.id}/${part}`, on),
        }}
        onEnlarge={props.onEnlarge}
      />
    ) : (
      <Thinking block={item} open={open()} onToggle={toggle} />
    );
  };

  return (
    <For each={props.items}>
      {(item) => (
        <Show when={idOf(item) && folded().has(idOf(item))} fallback={step(item)}>
          <Show when={runs().get(idOf(item)!)}>
            {(run) => {
              const id = `${idOf(item)}/steps`;
              const open = () => props.expanded.get(id) ?? run().some((one) => props.expanded.get(idOf(one)!));
              return (
                <div class="looked">
                  <button
                    type="button"
                    class="looked-line"
                    aria-expanded={open()}
                    onClick={() => props.onToggle(id, !open())}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6 4l4 4-4 4" />
                    </svg>
                    {lookingLabel(run())}
                  </button>
                  <Show when={open()}>
                    <For each={run()}>{step}</For>
                  </Show>
                </div>
              );
            }}
          </Show>
        </Show>
      )}
    </For>
  );
}
