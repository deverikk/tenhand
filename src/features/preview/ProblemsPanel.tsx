import { createSignal, For, Show } from "solid-js";
import { executeCommand } from "../../core";
import { Segmented } from "../../ui/Segmented";
import { Strip } from "../../ui/Strip";
import {
  isError,
  placeOf,
  problemsLabel,
  problemsText,
  summary,
  timesText,
  type CountedProblem,
  type PageProblems,
  type ProblemPage,
} from "./problems";
import "./ProblemsPanel.css";

const ADDED_MS = 1500;

const attach = (sessionId: string, url: string, problems: CountedProblem[]) =>
  executeCommand("session.attachLines", {
    sessionId,
    terminal: "Page errors",
    text: problemsText(url, problems),
    from: "page",
  }).catch((error) => console.error("[preview] could not add the errors to the message", error));

/** In the toolbar: how much went wrong on the page, and the way to the list. */
export function ProblemsButton(props: { problems: PageProblems }) {
  const { problems } = props;
  const here = () => problems.page().problems;
  return (
    <Show when={here().length || problems.earlier().length || problems.open()}>
      <button
        type="button"
        class="preview-problems"
        classList={{ quiet: !here().some(isError) }}
        aria-expanded={problems.open()}
        data-tip={problems.open() ? "Hide the errors" : "Show the errors under the page"}
        onClick={() => problems.setOpen(!problems.open())}
      >
        {problemsLabel(here())}
      </button>
    </Show>
  );
}

function Row(props: { problem: CountedProblem; onSend(): Promise<unknown> }) {
  const [added, setAdded] = createSignal(false);
  const send = async () => {
    await props.onSend();
    setAdded(true);
    setTimeout(() => setAdded(false), ADDED_MS);
  };
  const about = () => [placeOf(props.problem), timesText(props.problem.count)].filter(Boolean).join(" · ");
  return (
    <li class="problem">
      <Show when={!isError(props.problem)} fallback={<span class="problem-mark" role="img" aria-label="Error" />}>
        <svg class="problem-warning" viewBox="0 0 16 16" role="img" aria-label="Warning">
          <path d="M8 3l5.5 10h-11zM8 7v2.5M8 11.3h.01" />
        </svg>
      </Show>
      <span class="problem-text">
        <span class="problem-message" data-tip-cut data-tip={props.problem.message}>
          {props.problem.message}
        </span>
        <Show when={about()}>
          <span class="problem-about" data-tip={props.problem.address ?? undefined}>
            {about()}
          </span>
        </Show>
      </span>
      <Show when={isError(props.problem)}>
        <button
          type="button"
          class="problem-send"
          data-tip="Goes in the message box. Nothing is sent until you do"
          onClick={() => void send()}
        >
          {added() ? "Added" : "Send to Claude"}
        </button>
      </Show>
    </li>
  );
}

export function ProblemsPanel(props: { sessionId: string; problems: PageProblems }) {
  const { problems } = props;
  const [picked, setPicked] = createSignal<"console" | "network" | null>(null);
  const [before, setBefore] = createSignal(false);
  const pages = (): ProblemPage[] => (before() ? problems.earlier() : [problems.page()]);
  const of = (page: ProblemPage, tab: "console" | "network") =>
    page.problems
      .filter((problem) => (problem.level === "request") === (tab === "network"))
      .sort((a, b) => Number(isError(b)) - Number(isError(a)));
  const count = (tab: "console" | "network") => pages().reduce((sum, page) => sum + of(page, tab).length, 0);
  const tab = () => picked() ?? (!count("console") && count("network") ? "network" : "console");
  const shown = () => pages().filter((page) => of(page, tab()).length);

  return (
    <section class="problems" aria-label="Errors on the page">
      <div class="problems-head">
        <Segmented
          label="What went wrong"
          value={tab()}
          options={[
            { value: "console", label: `Console ${count("console")}` },
            { value: "network", label: `Network ${count("network")}` },
          ]}
          onChange={setPicked}
        />
        <span class="problems-gap" />
        <Show when={before() || problems.earlier().length}>
          <button
            type="button"
            class="problem-send quiet"
            onClick={() => {
              setPicked(null);
              setBefore(!before());
            }}
          >
            {before() ? "This page" : "Earlier pages"}
          </button>
        </Show>
        <button
          type="button"
          class="preview-tool"
          aria-label="Hide the errors"
          data-tip="Hide"
          onClick={() => problems.setOpen(false)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      <div class="problems-list">
        <For
          each={shown()}
          fallback={
            <p class="problems-none">
              {tab() === "network" ? "No failed requests" : "No errors or warnings"}
              {before() ? " on earlier pages." : " on this page."}
            </p>
          }
        >
          {(page) => (
            <>
              <Show when={before()}>
                <p class="problems-page">{page.url}</p>
              </Show>
              <ul>
                <For each={of(page, tab())}>
                  {(problem) => <Row problem={problem} onSend={() => attach(props.sessionId, page.url, [problem])} />}
                </For>
              </ul>
            </>
          )}
        </For>
      </div>
    </section>
  );
}

/** Says that the page has errors it didn't have before Claude's last change. */
export function NewProblems(props: { sessionId: string; problems: PageProblems }) {
  const { problems } = props;
  const news = () => problems.news();
  const send = async () => {
    await attach(props.sessionId, problems.page().url, news());
    problems.dismissNews();
  };
  return (
    <Show when={news().length}>
      <div class="problems-news">
        <Strip
          failed
          title={`${news().length} ${news().length === 1 ? "error" : "errors"} after Claude's last change`}
          body={summary(news())}
          onDismiss={problems.dismissNews}
        >
          <button
            type="button"
            class="strip-button primary"
            data-tip="Goes in the message box. Nothing is sent until you do"
            onClick={() => void send()}
          >
            {news().length === 1 ? "Send" : news().length === 2 ? "Send both" : "Send all"}
          </button>
          <Show when={!problems.open()}>
            <button type="button" class="strip-button" onClick={() => problems.setOpen(true)}>
              Show
            </button>
          </Show>
        </Strip>
      </div>
    </Show>
  );
}
