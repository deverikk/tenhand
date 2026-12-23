import { createEffect, createMemo, For, Show } from "solid-js";
import { SentAttachments } from "./AttachmentTiles";
import type { FileContext } from "./fileChips";
import { hydrateChips, promptHtml } from "./linkChips";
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
import { CompactedLine } from "./WaitLine";

function Prompt(props: { text: string; repo: string | null }) {
  let root!: HTMLParagraphElement;
  createEffect(() => {
    root.innerHTML = promptHtml(props.text, props.repo);
    hydrateChips(root);
  });
  return <p ref={root} onClick={onLinkClick} onContextMenu={onChipMenu} />;
}

export function UserMessage(props: { text: string; attachments?: Attachment[]; repo: string | null }) {
  return (
    <>
      <Show when={props.attachments?.length}>
        <SentAttachments attachments={props.attachments!} />
      </Show>
      <Show when={props.text}>
        <div class="message user">
          <Prompt text={props.text} repo={props.repo} />
        </div>
      </Show>
    </>
  );
}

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
  return (
    <For each={props.items}>
      {(item) => {
        if (item.kind === "compacted") return <CompactedLine made={item} />;
        if (item.kind === "prompt") {
          return (
            <div class="mid-turn">
              <UserMessage text={item.text} attachments={item.attachments} repo={props.repo} />
              <span class="meta">Read while Claude worked</span>
            </div>
          );
        }
        if (item.kind === "text") return <Markdown text={item.text} repo={props.repo} files={props.files} />;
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
      }}
    </For>
  );
}
