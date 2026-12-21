import { createEffect, createSignal, on, Show } from "solid-js";
import { EmptyState } from "../../ui/EmptyState";
import { Markdown, sessionPhaseOf } from "../session";
import { board } from "./cards";
import { PlanIcon } from "./icons";
import { approvePlan } from "./plan";
import "./PlanPane.css";

/** The open card's plan: editable while it waits for your approval, kept as approved after. */
export function PlanPane() {
  const card = () => board.opened();
  const asking = () => {
    const sessionId = card()?.sessionId;
    const phase = sessionId ? sessionPhaseOf(sessionId) : null;
    return phase?.kind === "plan" ? phase : null;
  };
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal("");
  const [approving, setApproving] = createSignal(false);
  createEffect(
    on(
      () => asking()?.requestId,
      () => setDraft(asking()?.plan ?? ""),
    ),
  );

  const approve = async () => {
    const open = card();
    const pending = asking();
    if (!open || !pending || approving()) return;
    setApproving(true);
    setError("");
    try {
      await approvePlan(open, pending, draft());
    } catch (reason) {
      setError(String(reason));
    } finally {
      setApproving(false);
    }
  };

  return (
    <div class="plan-pane">
      <Show
        when={asking()}
        fallback={
          <Show
            when={card()?.plan}
            fallback={
              <EmptyState
                icon={<PlanIcon />}
                title="No plan yet"
                body="Tasks with Plan first stop here with a plan for you to approve before the agent changes anything."
              />
            }
          >
            {(plan) => (
              <div class="plan-approved">
                <span class="plan-label">Approved plan</span>
                <Markdown text={plan()} />
              </div>
            )}
          </Show>
        }
      >
        <span class="plan-label">Plan ready · change it before you approve, or approve it as written</span>
        <textarea
          class="plan-editor mono"
          aria-label="Plan"
          value={draft()}
          spellcheck={false}
          onInput={(e) => setDraft(e.currentTarget.value)}
        />
        <Show when={error()}>
          <p class="plan-error" role="alert">
            {error()}
          </p>
        </Show>
        <div class="plan-foot">
          <button
            type="button"
            class="board-button primary"
            disabled={!draft().trim() || approving()}
            onClick={() => void approve()}
          >
            Approve plan
          </button>
        </div>
      </Show>
    </div>
  );
}
