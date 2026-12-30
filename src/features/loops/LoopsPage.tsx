import { openUrl } from "@tauri-apps/plugin-opener";
import { createEffect, createMemo, createResource, createSignal, For, on, Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { executeCommand } from "../../core";
import { timeOfDay } from "../../core/clock";
import { askConfirm } from "../../ui/confirm";
import { EmptyState, FolderOpenIcon } from "../../ui/EmptyState";
import { Spinner } from "../../ui/Spinner";
import { formatCost, modeLabel, SessionMenu } from "../session";
import { resetText } from "../usage";
import {
  AllowIcon,
  AsksIcon,
  BudgetIcon,
  ClockIcon,
  DoneIcon,
  FoldIcon,
  KeyIcon,
  LookIcon,
  LoopIcon,
  MoreIcon,
  NightIcon,
  OffIcon,
  OutsideIcon,
  PlanIcon,
  PlusIcon,
  StoppedIcon,
} from "./icons";
import { LoopDialog } from "./LoopDialog";
import {
  askingText,
  at,
  isWorkFailure,
  itemLabel,
  needEnds,
  needsYou,
  rowsOf,
  type Listed,
  type LoopState,
  type Need,
  type Pass,
} from "./loops";
import { loops } from "./store";
import "./Loops.css";

const FailedMark = () => <span class="loop-failed" aria-hidden="true" />;

const GLYPHS: Record<LoopState["kind"], () => JSX.Element> = {
  allow: AllowIcon,
  asks: AsksIcon,
  off: OffIcon,
  working: Spinner,
  checking: LookIcon,
  stuck: FailedMark,
  need: KeyIcon,
  budget: BudgetIcon,
  hours: NightIcon,
  plan: PlanIcon,
  sleeping: ClockIcon,
};

const usd = (amount: number) => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
const failures = (loop: Listed) =>
  isWorkFailure(loop.note) ? `Claude failed ${loop.strikes} times` : `Check failed ${loop.strikes} times`;
const clock = (time: number) => resetText(time, loops.now());

function stateText(state: LoopState, loop: Listed): string {
  switch (state.kind) {
    case "allow":
      return state.changed ? "Changed, allow it again" : loop.check ? "Allow its check first" : "Allow it first";
    case "asks":
      return "Asks something";
    case "off":
      return state.pass ? `Off, finishes ${state.pass.title}` : "Off";
    case "working":
      return state.passes.length > 1
        ? `Working on ${state.passes.length} things`
        : loop.check
          ? `Working on ${state.passes[0].title}`
          : "Working";
    case "checking":
      return "Looking for work";
    case "stuck":
      return failures(loop);
    case "need":
      return state.need.renewedAt === null ? `Needs: ${state.need.name}` : `${state.need.name} ended`;
    case "budget":
      return `Used today's ${usd(loop.budgetPerDay ?? 0)}. Goes on tomorrow`;
    case "hours":
      return `Sleeps until ${clock(state.until)}`;
    case "plan":
      return `Leaves the rest of your plan to you. Goes on at ${clock(state.until)}`;
    case "sleeping":
      return state.until <= loops.now()
        ? "Starts in a moment"
        : `Next ${loop.check ? "check" : "start"} at ${clock(state.until)}`;
  }
}

const left = (until: number) => {
  const minutes = Math.max(1, Math.round((until - loops.now()) / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${Math.round(hours / 24)} days`;
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
};

const summaryOf = (loop: Listed) => [
  `Every ${loop.every} min`,
  ...(loop.hours
    ? [[loop.hours.from, loop.hours.to].map((time) => timeOfDay(at(time, loops.now()))).join(" to ")]
    : []),
  loop.session === "same" ? "Always the same session" : loop.check ? "New session for each item" : "New session",
  ...(loop.session === "new" && loop.atOnce > 1 ? [`${loop.atOnce} at once`] : []),
];

function List(props: { loops: Listed[]; chosen: string; onChoose(name: string): void }) {
  return (
    <nav class="loop-list" aria-label="Loops">
      <For each={props.loops}>
        {(loop) => {
          const state = createMemo(() => loops.state(loops.project(), loop));
          return (
            <button
              type="button"
              class="loop-item"
              classList={{
                asks: needsYou(state(), loop) || state().kind === "allow",
                bad: state().kind === "stuck",
                off: state().kind === "off",
              }}
              aria-current={loop.name === props.chosen ? "true" : undefined}
              onClick={() => props.onChoose(loop.name)}
            >
              <span class="loop-glyph">
                <Dynamic component={GLYPHS[state().kind]} />
              </span>
              <span class="loop-item-text">
                <b>{loop.name}</b>
                <span>{stateText(state(), loop)}</span>
              </span>
            </button>
          );
        }}
      </For>
    </nav>
  );
}

function Section(props: { title: string; count?: number; children: JSX.Element }) {
  return (
    <section class="loop-section">
      <h3>
        {props.title}
        <Show when={props.count}>
          <span>{props.count}</span>
        </Show>
      </h3>
      {props.children}
    </section>
  );
}

const openSession = (sessionId: string) => void executeCommand("session.show", { sessionId });

const OpenButton = (props: { pass: Pass; primary?: boolean }) => (
  <Show when={props.pass.sessionId}>
    {(id) => (
      <button
        type="button"
        class="loop-button small"
        classList={{ primary: props.primary, quiet: !props.primary }}
        aria-label={`Open the session of ${props.pass.title}`}
        onClick={() => openSession(id())}
      >
        Open
      </button>
    )}
  </Show>
);

function WorkRow(props: { pass: Pass }) {
  const text = () => {
    const { endedAt, outcome, summary, title } = props.pass;
    if (endedAt === null) return `Working on ${title}`;
    if (outcome === "done") return summary || title;
    return `${title}: ${summary || (outcome === "failed" ? "It failed" : "Stopped")}`;
  };
  const mark = () => {
    if (props.pass.endedAt === null) return <Spinner />;
    if (props.pass.outcome === "done") return <DoneIcon />;
    return props.pass.outcome === "failed" ? <FailedMark /> : <StoppedIcon />;
  };
  return (
    <li class="loop-row" classList={{ done: props.pass.outcome === "done" }}>
      <time dateTime={new Date(props.pass.at).toISOString()}>{clock(props.pass.at)}</time>
      <span class="loop-mark">{mark()}</span>
      <b class="loop-row-text" data-tip={text()}>
        {text()}
      </b>
      <OpenButton pass={props.pass} />
      <span class="loop-cost">{props.pass.costUsd ? formatCost(props.pass.costUsd) : ""}</span>
    </li>
  );
}

function IdleRow(props: { passes: Pass[] }) {
  const [open, setOpen] = createSignal(false);
  const first = () => clock(props.passes.at(-1)!.at);
  const last = () => clock(props.passes[0].at);
  return (
    <li class="loop-idle">
      <button type="button" class="loop-row fold" aria-expanded={open()} onClick={() => setOpen(!open())}>
        <span class="loop-fold" classList={{ open: open() }}>
          <FoldIcon />
        </span>
        <span class="loop-row-text">
          {props.passes.length === 1 ? "1 check found nothing" : `${props.passes.length} checks found nothing`}
        </span>
        <span class="loop-quiet">{first() === last() ? first() : `${first()} to ${last()}`}</span>
      </button>
      <Show when={open()}>
        <div class="loop-times">
          <For each={[...props.passes].reverse()}>{(pass) => <span>{clock(pass.at)}</span>}</For>
        </div>
      </Show>
    </li>
  );
}

function Lines(props: { label: string; before?: string | null; now: string; mono?: boolean }) {
  const changed = () => props.before !== undefined && (props.before ?? "") !== props.now;
  return (
    <div>
      <span class="loop-label">
        {props.label}
        <Show when={props.before !== undefined && !changed()}>
          <span class="loop-quiet"> Not changed</span>
        </Show>
      </span>
      <Show
        when={changed()}
        fallback={
          <pre class="loop-pre" classList={{ mono: props.mono }}>
            {props.now}
          </pre>
        }
      >
        <div class="loop-diff" classList={{ mono: props.mono }}>
          <Show when={props.before}>
            <div class="removed">
              <i aria-label="Before">−</i>
              <span>{props.before}</span>
            </div>
          </Show>
          <Show when={props.now}>
            <div class="added">
              <i aria-label="Now">+</i>
              <span>{props.now}</span>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}

function Approval(props: { loop: Listed; busy: boolean; onAllow(): void; onRemove(): void }) {
  const before = () => props.loop.allowedBefore ?? undefined;
  const does = () => {
    const { loop } = props;
    return [
      ...summaryOf(loop),
      loop.worktree ? "Own worktree" : "Works in your files",
      ...(loop.permissionMode ? [modeLabel(loop.permissionMode)] : []),
      loop.budgetPerDay ? `At most ${usd(loop.budgetPerDay)} a day` : "No spending limit",
    ];
  };
  return (
    <div class="loop-ask">
      <div class="loop-ask-head">
        <span class="loop-ask-icon">
          <AllowIcon />
        </span>
        <div>
          <b>{before() ? "This loop changed since you allowed it" : "This loop came with the project's files"}</b>
          <span>{before() ? "It waits until you allow it again" : "Nothing runs until you allow it"}</span>
        </div>
      </div>
      <Show when={props.loop.check || before()?.check}>
        <Lines label="Its check" before={before()?.check} now={props.loop.check ?? ""} mono />
      </Show>
      <Lines label="What it tells Claude" before={before()?.prompt} now={props.loop.prompt} />
      <p class="loop-quiet">{does().join(" · ")}</p>
      <div class="loop-actions">
        <button type="button" class="loop-button primary" disabled={props.busy} onClick={() => props.onAllow()}>
          Allow and turn on
        </button>
        <button type="button" class="loop-button quiet" onClick={() => props.onRemove()}>
          Remove…
        </button>
      </div>
    </div>
  );
}

const needLine = (need: Need) => {
  const ends = needEnds(need);
  if (need.renewedAt === null) return "Say when you have it";
  return ends <= loops.now() ? `Ended at ${clock(ends)}` : `Ends ${clock(ends)}, in ${left(ends)}`;
};

const SKIPPED = { working: "", again: "Just worked on", tries: "Worked on 3 times today" };

function Detail(props: { loop: Listed; onEdit(): void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [menu, setMenu] = createSignal<HTMLElement>();
  const name = () => props.loop.name;
  createEffect(on([name, loops.project], () => setError("")));
  const state = createMemo(() => loops.state(loops.project(), props.loop));
  const about = createMemo(() => [loops.project(), name(), loops.version()].join("\n"));
  const [passes] = createResource(about, () => loops.passes(name()).catch(() => []));
  const [changes] = createResource(about, () => loops.changes(name()).catch(() => []));
  const asking = createMemo(() => {
    const now = state();
    return now.kind === "asks" ? now.pass : null;
  });
  const waiting = () => loops.waiting(name());
  const limit = () => props.loop.budgetPerDay;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(String(reason).replace(/^Error: /, ""));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    const sure = await askConfirm({
      title: `Remove “${name()}”?`,
      body: "It stops checking for everyone on this project. Its sessions and what they did stay.",
      action: "Remove",
      danger: true,
    });
    if (sure) await run(() => loops.remove(name()));
  };
  const renew = (need: Need) => void run(() => loops.renew(name(), need.name));
  const checkNow = () =>
    void loops.checkNow(name()).catch((reason) => setError(String(reason).replace(/^Error: /, "")));

  return (
    <div class="loop-detail">
      <header>
        <div class="loop-title">
          <h2>{name()}</h2>
          <p>{stateText(state(), props.loop)}</p>
        </div>
        <Show when={props.loop.allowed}>
          <Show when={props.loop.on}>
            <button
              type="button"
              class="loop-button"
              disabled={busy() || ["checking", "working", "asks"].includes(state().kind)}
              onClick={checkNow}
            >
              {props.loop.check ? "Check now" : "Start now"}
            </button>
          </Show>
          <button
            type="button"
            class="loop-button"
            disabled={busy()}
            onClick={() => void run(() => loops.turn(name(), !props.loop.on))}
          >
            {props.loop.on ? "Pause" : "Turn on"}
          </button>
          <button type="button" class="loop-button" onClick={() => props.onEdit()}>
            Change…
          </button>
          <button
            type="button"
            class="loop-button quiet icon"
            aria-label={`More for ${name()}`}
            aria-haspopup="menu"
            aria-expanded={!!menu()}
            onClick={(e) => setMenu(menu() ? undefined : e.currentTarget)}
          >
            <MoreIcon />
          </button>
        </Show>
      </header>
      <div class="loop-body">
        <Show when={error()}>
          <p class="loop-error" role="alert">
            {error()}
          </p>
        </Show>
        <Show
          when={props.loop.allowed}
          fallback={
            <Approval
              loop={props.loop}
              busy={busy()}
              onAllow={() => {
                const { needs, ...loop } = props.loop;
                const shown = { ...loop, needs: needs.map(({ name, lastsHours }) => ({ name, lastsHours })) };
                void run(() => loops.allow(shown));
              }}
              onRemove={() => void remove()}
            />
          }
        >
          <div class="loop-facts">
            <span class="loop-fact-list">
              <For each={summaryOf(props.loop)}>{(fact) => <span>{fact}</span>}</For>
            </span>
            <span class="loop-spent">
              <Show when={limit()}>
                {(most) => (
                  <span
                    class="loop-meter"
                    role="img"
                    aria-label={`${formatCost(props.loop.spentToday)} of ${usd(most())} used today`}
                  >
                    <i style={{ width: `${Math.min(100, (100 * props.loop.spentToday) / most())}%` }} />
                  </span>
                )}
              </Show>
              <span>
                <b>{formatCost(props.loop.spentToday)}</b>
                {limit() ? ` of ${usd(limit()!)} today` : " today"}
              </span>
            </span>
          </div>
          <Show when={state().kind === "stuck"}>
            <div class="loop-notice">
              <FailedMark />
              <div>
                <b>{failures(props.loop)}</b>
                <span>It waits until you look at it</span>
                <Show when={props.loop.note}>
                  <pre class="loop-pre mono">{props.loop.note}</pre>
                </Show>
                <div class="loop-actions">
                  <button type="button" class="loop-button small primary" disabled={busy()} onClick={checkNow}>
                    {props.loop.check ? "Check now" : "Start now"}
                  </button>
                  <button type="button" class="loop-button small quiet" onClick={() => props.onEdit()}>
                    Change…
                  </button>
                </div>
              </div>
            </div>
          </Show>
          <Show when={asking()}>
            {(pass) => (
              <Section title="Needs you">
                <div class="loop-ask one">
                  <AsksIcon />
                  <span class="loop-row-text">
                    <b>{pass().title}</b>
                    <span>Its session waits for your answer</span>
                  </span>
                  <OpenButton pass={pass()} primary />
                </div>
              </Section>
            )}
          </Show>
          <Show when={waiting().length}>
            <Section title="Next in line" count={waiting().length}>
              <ol class="loop-rows">
                <For each={waiting()}>
                  {(item, index) => (
                    <li class="loop-row">
                      <span class="loop-number" aria-hidden="true">
                        {index() + 1}
                      </span>
                      <b class="loop-row-text">{itemLabel(item)}</b>
                      <span class="loop-quiet">{item.skipped ? SKIPPED[item.skipped] : item.why}</span>
                    </li>
                  )}
                </For>
              </ol>
            </Section>
          </Show>
          <Show when={props.loop.needs.length}>
            <Section title="Things it needs">
              <ul class="loop-rows">
                <For each={props.loop.needs}>
                  {(need) => (
                    <li class="loop-row" classList={{ warn: needEnds(need) <= loops.now() }}>
                      <span class="loop-mark">
                        <KeyIcon />
                      </span>
                      <span class="loop-row-text">
                        <b>{need.name}</b>
                        <span>{needLine(need)}</span>
                      </span>
                      <button
                        type="button"
                        class="loop-button small"
                        aria-label={`${need.name} renewed`}
                        disabled={busy()}
                        onClick={() => renew(need)}
                      >
                        Renewed
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Section>
          </Show>
          <Section title="Latest passes">
            <Show
              when={passes.latest?.length}
              fallback={<p class="loop-quiet">Nothing yet. What it finds and does shows up here.</p>}
            >
              <ul class="loop-rows">
                <For each={rowsOf(passes.latest ?? [])}>
                  {(row) => (row.kind === "work" ? <WorkRow pass={row.pass} /> : <IdleRow passes={row.passes} />)}
                </For>
              </ul>
            </Show>
          </Section>
          <Show when={changes.latest?.length}>
            <Section title="Changed outside this PC">
              <ul class="loop-rows">
                <For each={changes.latest}>
                  {(change) => (
                    <li class="loop-row">
                      <span class="loop-mark">
                        <OutsideIcon />
                      </span>
                      <Show when={change.link} fallback={<b class="loop-row-text">{change.what}</b>}>
                        {(link) => (
                          <button
                            type="button"
                            class="loop-row-text loop-link"
                            data-tip={link()}
                            onClick={() => void openUrl(link())}
                          >
                            {change.what}
                          </button>
                        )}
                      </Show>
                      <span class="loop-quiet">{change.where}</span>
                      <time class="end">{clock(change.at)}</time>
                    </li>
                  )}
                </For>
              </ul>
            </Section>
          </Show>
        </Show>
      </div>
      <Show when={menu()} keyed>
        {(anchor) => (
          <SessionMenu
            label={`More for ${name()}`}
            at={{ x: anchor.getBoundingClientRect().right - 160, y: anchor.getBoundingClientRect().bottom + 4 }}
            trigger={anchor}
            actions={[{ label: "Remove…", danger: true, run: () => void remove() }]}
            onClose={(refocus) => {
              setMenu();
              if (refocus) anchor.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}

export function LoopsPage() {
  void loops.refresh();
  const [editing, setEditing] = createSignal<{ loop: Listed | null }>();
  const all = createMemo(() => {
    const listed = loops.here() ?? [];
    const asks = (loop: Listed) => needsYou(loops.state(loops.project(), loop), loop);
    return [...listed].sort((a, b) => Number(asks(b)) - Number(asks(a)));
  });
  const chosen = createMemo(() => all().find(({ name }) => name === loops.chosen()) ?? all()[0]);
  const line = () => {
    const asking = askingText(all().filter((loop) => needsYou(loops.state(loops.project(), loop), loop)).length);
    return [`${all().filter(({ on }) => on).length} on`, ...(asking ? [asking] : [])].join(" · ");
  };
  const NewButton = () => (
    <button type="button" class="loop-button primary" onClick={() => setEditing({ loop: null })}>
      <PlusIcon />
      New loop
    </button>
  );

  return (
    <div class="loops">
      <header class="loops-head">
        <div>
          <h1>Loops</h1>
          <Show when={all().length}>
            <p>{line()}</p>
          </Show>
        </div>
        <Show when={all().length}>
          <NewButton />
        </Show>
      </header>
      <Show
        when={loops.project()}
        fallback={
          <EmptyState icon={<FolderOpenIcon />} title="No project open" body="Open a project to see its loops." />
        }
      >
        <Show when={loops.failure()}>
          <p class="loop-error" role="alert">
            {loops.failure()}
          </p>
        </Show>
        <Show
          when={chosen()}
          fallback={
            <Show when={loops.here() && !loops.failure()}>
              <EmptyState
                icon={<LoopIcon />}
                title="No loops yet"
                body="A loop checks for work on its own and starts Claude only when there is some."
                action={<NewButton />}
              />
            </Show>
          }
        >
          {(loop) => (
            <div class="loops-both">
              <List loops={all()} chosen={loop().name} onChoose={loops.choose} />
              <Detail loop={loop()} onEdit={() => setEditing({ loop: loop() })} />
            </div>
          )}
        </Show>
      </Show>
      <Show when={editing()}>{(edit) => <LoopDialog loop={edit().loop} onClose={() => setEditing(undefined)} />}</Show>
    </div>
  );
}
