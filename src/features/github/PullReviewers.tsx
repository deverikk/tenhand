import { invoke } from "@tauri-apps/api/core";
import { createEffect, createMemo, createResource, createSignal, For, Match, on, Show, Switch } from "solid-js";
import type { ChangedFile } from "../session/review";
import { Spinner } from "../../ui/Spinner";
import { Strip } from "../../ui/Strip";
import { AttentionIcon, CheckMarkIcon, ClockIcon } from "./icons";
import { PickMenu } from "./PickMenu";
import {
  askedKeys,
  personKey,
  reviewChanges,
  reviewerGroups,
  reviewerLine,
  weightiest,
  whyNot,
  type Choices,
  type People,
  type Refused,
  type Reviewer,
} from "./pullEdit";
import "./PullEdit.css";

type Changes = ReturnType<typeof reviewChanges>;

interface Problem {
  title: string;
  body: string;
  again?: Changes;
}

export function PullReviewers(props: {
  repo: string;
  number: number;
  files: ChangedFile[];
  people: People | undefined;
  error?: string;
  onChanged(): Promise<unknown>;
}) {
  let edit!: HTMLButtonElement;
  const [ticked, setTicked] = createSignal<Set<string> | null>(null);
  const [sending, setSending] = createSignal<Changes | null>(null);
  const [problems, setProblems] = createSignal<Problem[]>([]);
  createEffect(
    on(
      () => `${props.repo}#${props.number}`,
      () => {
        setTicked(null);
        setSending(null);
        setProblems([]);
      },
      { defer: true },
    ),
  );
  const picking = createMemo(() => ticked() !== null);
  const [choices] = createResource(
    () => (picking() ? { repo: props.repo, number: props.number, files: weightiest(props.files) } : null),
    (key) => invoke<Choices>("github_reviewer_choices", key),
  );
  const loaded = () => (choices.state === "ready" ? choices() : undefined);
  const reviewers = () => props.people?.reviewers ?? [];
  const groups = () => reviewerGroups(loaded() ?? { suggested: [], everyone: [] }, reviewers());

  const nameOf = (id: string) => {
    const known = loaded();
    return [...reviewers(), ...(known?.suggested ?? []), ...(known?.everyone ?? [])].find((one) => one.id === id)?.name;
  };

  const send = async (changes: Changes) => {
    const { repo, number } = props;
    const here = () => props.repo === repo && props.number === number;
    const names = new Map(changes.ask.concat(changes.takeBack).map((one) => [one.id, nameOf(one.id) ?? one.id]));
    setSending(changes);
    setProblems([]);
    try {
      const refused = await invoke<Refused[]>("github_change_reviewers", { repo, number, ...changes });
      if (!here()) return;
      setProblems(
        refused.map(({ id, message }) => ({
          title: changes.ask.some((one) => one.id === id)
            ? `${names.get(id)} can't be asked`
            : `${names.get(id)} is still asked`,
          body: message,
        })),
      );
      await props.onChanged();
    } catch (error) {
      if (here()) setProblems([{ title: "Couldn't change the reviewers", body: whyNot(error), again: changes }]);
    } finally {
      if (here()) setSending(null);
    }
  };

  const close = () => {
    const chosen = ticked();
    if (!chosen) return;
    const changes = reviewChanges(reviewers(), chosen);
    setTicked(null);
    if (changes.ask.length || changes.takeBack.length) void send(changes);
  };
  const toggle = (key: string) => {
    const next = new Set(ticked());
    if (!next.delete(key)) next.add(key);
    setTicked(next);
  };

  const leaving = (one: Reviewer) => sending()?.takeBack.some((other) => personKey(other) === personKey(one));
  const shown = () => {
    const asking = new Set(sending()?.ask.map(personKey));
    return reviewers().filter((one) => !leaving(one) && !asking.has(personKey(one)));
  };

  return (
    <section class="pe-people">
      <div class="pe-people-head">
        <h4>Reviewers</h4>
        <Show when={props.people?.canAsk}>
          <button
            type="button"
            class="pr-button quiet"
            aria-label="Edit reviewers"
            aria-haspopup="listbox"
            aria-expanded={!!ticked()}
            ref={edit}
            disabled={!!sending()}
            onClick={() => (ticked() ? close() : setTicked(new Set(askedKeys(reviewers()))))}
          >
            Edit
          </button>
        </Show>
      </div>
      <For each={shown()}>
        {(one) => (
          <span class="pe-person">
            <ReviewerIcon state={one.state} />
            <span>{reviewerLine(one, Date.now())}</span>
          </span>
        )}
      </For>
      <For each={sending()?.ask}>
        {(one) => (
          <span class="pe-person" role="status">
            <Spinner />
            <span>Asking {nameOf(one.id) ?? one.id}</span>
          </span>
        )}
      </For>
      <Switch>
        <Match when={props.error && !props.people}>
          <p class="pe-quiet">{props.error}</p>
        </Match>
        <Match when={props.people && !shown().length && !sending()}>
          <p class="pe-quiet">No one yet.</p>
        </Match>
      </Switch>
      <Show when={props.people && !props.people.canAsk}>
        <p class="pe-quiet">Only people with access to this repository can ask for reviews.</p>
      </Show>
      <For each={problems()}>
        {(problem) => (
          <div class="pe-strip">
            <Strip failed title={problem.title} body={problem.body}>
              <Show
                when={problem.again}
                fallback={
                  <button
                    type="button"
                    class="strip-button"
                    onClick={() => setProblems(problems().filter((other) => other !== problem))}
                  >
                    Remove
                  </button>
                }
              >
                {(again) => (
                  <button type="button" class="strip-button" onClick={() => void send(again())}>
                    Try again
                  </button>
                )}
              </Show>
            </Strip>
          </div>
        )}
      </For>
      <Show when={ticked()}>
        {(chosen) => (
          <PickMenu
            anchor={edit}
            label="Reviewers"
            placeholder="Find someone"
            groups={groups()}
            ticked={chosen()}
            loading={choices.loading}
            error={choices.error ? whyNot(choices.error) : undefined}
            empty="No one with access matches."
            foot="They're asked when this closes"
            onPick={(pick) => toggle(pick.key)}
            onClose={close}
          />
        )}
      </Show>
    </section>
  );
}

function ReviewerIcon(props: { state: Reviewer["state"] }) {
  return (
    <span class={`pe-person-mark ${props.state}`}>
      <Switch fallback={<ClockIcon />}>
        <Match when={props.state === "approved"}>
          <CheckMarkIcon />
        </Match>
        <Match when={props.state === "changes"}>
          <AttentionIcon />
        </Match>
        <Match when={props.state === "commented" || props.state === "dismissed"}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 3.5h10v7H7.5L4.5 13v-2.5H3z" />
          </svg>
        </Match>
      </Switch>
    </span>
  );
}
