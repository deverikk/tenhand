import { invoke } from "@tauri-apps/api/core";
import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import { events, executeCommand } from "../../core";
import { EmptyState } from "../../ui/EmptyState";
import { Busy, LoadNote, Skeleton } from "../../ui/Loading";
import { Segmented } from "../../ui/Segmented";
import { ProjectTile } from "../session/ProjectSwitcher";
import { projectFor, projectKey } from "../session/projects";
import { costNote } from "../session/spending";
import { formatTokens } from "../session/usage";
import { plan } from "./plan";
import { GaugeIcon, LimitRow } from "./PlanUsagePanel";
import { SpendingChart } from "./SpendingChart";
import {
  changeText,
  dollarsAndCents,
  RANGES,
  spendingOver,
  type ProjectSpending,
  type Range,
  type Spending,
} from "./spending";
import "./UsagePage.css";

const LONGEST = Math.max(...RANGES);
const [range, setRange] = createSignal<Range>(30);

export function UsagePage() {
  const [read, { refetch }] = createResource(async () => ({
    // Twice the longest range, to compare it with the one before.
    rows: await invoke<Spending[]>("read_spending", { days: LONGEST * 2 }),
    now: Date.now(),
  }));
  // Reading `latest` throws after a failure.
  const loaded = createMemo<ReturnType<typeof read>>((before) => (read.error ? before : (read.latest ?? before)));
  const view = createMemo(() => {
    const data = loaded();
    return data && spendingOver(data.rows, range(), data.now, projectKey);
  });

  onMount(plan.refresh);
  const following = events.on("sidecar.event", ({ payload: event }) => {
    const spent = event.type === "session.message" && event.payload.message.type === "result";
    if (spent || event.type === "session.ended") void refetch();
  });
  onCleanup(() => following.dispose());

  const note = () => {
    const usage = plan.usage();
    return (usage && costNote(usage.plan, false)) || "Estimated at API prices.";
  };

  return (
    <div class="usage-page">
      <div class="usage-body">
        <header class="usage-head">
          <h1>Usage</h1>
          <Segmented
            label="Range"
            value={String(range())}
            options={RANGES.map((days) => ({ value: String(days), label: `${days} days` }))}
            onChange={(days) => setRange(Number(days) as Range)}
          />
        </header>

        <Show when={plan.usage()}>
          {(usage) => (
            <Section title="Plan limits" detail={usage().plan ? `${usage().plan} plan` : undefined}>
              <div class="usage-limits">
                <For each={usage().limits} fallback={<p class="usage-note">No limits reported yet.</p>}>
                  {(limit) => <LimitRow limit={limit} now={plan.now()} />}
                </For>
              </div>
            </Section>
          )}
        </Show>

        <Show when={read.error}>
          <section>
            <LoadNote
              failed
              title="Couldn't load your spending"
              body="Your sessions aren't affected."
              onRetry={() => void refetch()}
            />
          </section>
        </Show>
        <Show
          when={view()}
          fallback={
            <Show when={read.loading}>
              <SpendingSkeleton />
            </Show>
          }
        >
          {(shown) => (
            <Show when={shown().projects.length} fallback={<NothingSpent never={!loaded()?.rows.length} />}>
              <Section title="Spending" detail={`Last ${range()} days`}>
                <p class="usage-total">
                  <b>{dollarsAndCents(shown().total.costUsd)}</b>
                  <span>{formatTokens(shown().total.tokens)} tokens</span>
                  <Show when={changeText(shown().total.costUsd, shown().before.costUsd, range())}>
                    {(change) => <span>{change()}</span>}
                  </Show>
                </p>
                <p class="usage-note">{note()}</p>
                <SpendingChart days={shown().days} total={shown().total.costUsd} />
              </Section>
              <Section title="By project">
                <div class="usage-projects">
                  <div class="usage-project usage-columns" aria-hidden="true">
                    <span class="usage-name">Project</span>
                    <span class="usage-wide">Sessions</span>
                    <span class="usage-wide">Tokens</span>
                    <span class="usage-wide usage-share-name">Share of cost</span>
                    <span>Cost</span>
                  </div>
                  <For each={shown().projects}>
                    {(project) => <ProjectRow spent={project} total={shown().total.costUsd} />}
                  </For>
                </div>
              </Section>
            </Show>
          )}
        </Show>
      </div>
    </div>
  );
}

function Section(props: { title: string; detail?: string; children: JSX.Element }) {
  return (
    <section>
      <div class="usage-section-head">
        <h2>{props.title}</h2>
        <span>{props.detail}</span>
      </div>
      {props.children}
    </section>
  );
}

function ProjectRow(props: { spent: ProjectSpending; total: number }) {
  const project = () => projectFor(props.spent.folder);
  const sessions = () => `${props.spent.sessions} session${props.spent.sessions === 1 ? "" : "s"}`;
  const tokens = () => formatTokens(props.spent.tokens);
  const share = () => (props.total > 0 ? (props.spent.costUsd / props.total) * 100 : 0);
  const cells = () => (
    <>
      <ProjectTile project={project()} />
      <span class="usage-name">
        <b>{project().name}</b>
        <span class="usage-under">
          {sessions()} · {tokens()} tokens
        </span>
      </span>
      <span class="usage-wide usage-number">{props.spent.sessions}</span>
      <span class="usage-wide usage-number">{tokens()}</span>
      <span class="usage-wide usage-share">
        <span style={{ width: `${share()}%` }} />
      </span>
      <span class="usage-number usage-cost">{dollarsAndCents(props.spent.costUsd)}</span>
    </>
  );
  return (
    <Show when={project().path} fallback={<div class="usage-project">{cells()}</div>}>
      {(path) => (
        <button
          type="button"
          class="usage-project"
          aria-label={`${project().name}, ${sessions()}, ${tokens()} tokens, ${dollarsAndCents(props.spent.costUsd)}`}
          onClick={() => void executeCommand("project.openHome", { path: path() })}
        >
          {cells()}
        </button>
      )}
    </Show>
  );
}

function NothingSpent(props: { never: boolean }) {
  const start = "Start a session and its cost shows up here.";
  return (
    <section>
      <EmptyState
        icon={<GaugeIcon />}
        title={props.never ? "Nothing spent yet" : `Nothing in the last ${range()} days`}
        body={props.never || range() === LONGEST ? start : "Try a longer range."}
      />
    </section>
  );
}

function SpendingSkeleton() {
  return (
    <section>
      <Busy label="Loading usage" class="usage-loading">
        <Skeleton width="72px" height="10px" />
        <Skeleton width="220px" height="20px" />
        <Skeleton width="100%" height="160px" />
        <For each={[40, 32, 24]}>{(width) => <Skeleton width={`${width}%`} height="12px" />}</For>
      </Busy>
    </section>
  );
}
