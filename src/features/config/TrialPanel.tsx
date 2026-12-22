import { createSignal, onMount, Show } from "solid-js";
import { currentProject } from "../session";
import { MessageList } from "../session/MessageList";
import { PermissionPrompt } from "../session/PermissionPrompt";
import { answeredInput, isQuestion, questionsOf } from "../session/questions";
import { QuestionPrompt } from "../session/QuestionPrompt";
import { BoltIcon, CrossIcon } from "./icons";
import { openedSkill, type Skill } from "./skills";
import { trialStore as store } from "./trialStore";

const NEAR_BOTTOM = 80;

export function TrialPanel(props: { skill: Skill; name: string; text: string; onClose(): void }) {
  let scroller: HTMLDivElement | undefined;
  let field: HTMLTextAreaElement | undefined;
  let following = true;
  const mine = () => store.trial()?.path === props.skill.path;
  const run = () => (mine() ? store.run() : undefined);
  const turns = () => run()?.turns ?? [];
  const running = () => mine() && store.running();
  const [writing, setWriting] = createSignal(!mine());
  const [prompt, setPrompt] = createSignal(turns()[0]?.prompt ?? "");
  onMount(() => field?.focus());

  const start = () => {
    if (!prompt().trim()) return;
    following = true;
    setWriting(false);
    void store.start(props.skill, props.name, props.text, currentProject.folder(), prompt().trim());
  };
  const unopened = () =>
    !running() &&
    turns().at(-1)?.status === "done" &&
    !openedSkill(turns(), props.name) &&
    !prompt().trim().startsWith(`/${props.name}`);
  const status = () => {
    if (running()) return "Working in a copy of the project";
    if (unopened()) return `Claude didn't open ${props.name}`;
    const took = store.took();
    return took === null ? "" : `Took ${Math.max(1, Math.round(took / 1000))} s`;
  };

  return (
    <aside class="config-trial" aria-label={`Trying ${props.name}`}>
      <header>
        <BoltIcon />
        <b>Trying {props.name}</b>
        <button
          type="button"
          class="config-icon-button"
          aria-label="Close and delete the copy"
          data-tip="Close and delete the copy"
          onClick={() => props.onClose()}
        >
          <CrossIcon />
        </button>
      </header>
      <Show
        when={!writing()}
        fallback={
          <div class="config-trial-start">
            <textarea
              class="config-input area"
              rows={3}
              aria-label="What to say to Claude"
              placeholder="Something you'd say"
              ref={field}
              value={prompt()}
              onInput={(e) => setPrompt(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
                e.preventDefault();
                start();
              }}
            />
            <p class="config-note">
              {currentProject.folder()
                ? "Runs in a copy of the project as it was last committed, with this text, saved or not. The copy is deleted when you close it."
                : "Runs in an empty folder with this text, saved or not. The folder is deleted when you close it."}{" "}
              It uses your plan like any session.
            </p>
          </div>
        }
      >
        <div
          class="config-trial-body"
          ref={scroller}
          onScroll={(e) => {
            const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
            following = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM;
          }}
        >
          <MessageList
            withoutFiles
            turns={turns()}
            cwd={store.trial()?.cwd ?? ""}
            project={currentProject.folder()}
            scroller={() => scroller}
            wait={run()?.wait}
            onLayout={() => {
              if (following && scroller) scroller.scrollTop = scroller.scrollHeight;
            }}
          />
        </div>
        <Show when={run()?.permissions[0]} keyed>
          {(request) => (
            <div class="config-trial-ask">
              <Show
                when={isQuestion(request)}
                fallback={
                  <PermissionPrompt
                    request={request}
                    cwd={store.trial()?.cwd ?? ""}
                    queued={run()?.permissions.length ?? 1}
                    answering={run()?.answering ?? false}
                    others={0}
                    onAnswer={(reply) => void store.answer(request, reply)}
                  />
                }
              >
                <QuestionPrompt
                  requestId={request.requestId}
                  questions={questionsOf(request.input)}
                  queued={run()?.permissions.length ?? 1}
                  answering={run()?.answering ?? false}
                  onAnswer={(answers) =>
                    void store.answer(request, {
                      decision: "allow",
                      input: answeredInput(request.input, questionsOf(request.input), answers),
                    })
                  }
                  onLeave={() => scroller?.focus()}
                />
              </Show>
            </div>
          )}
        </Show>
      </Show>
      <footer class="config-foot">
        <Show
          when={!writing()}
          fallback={
            <>
              <span />
              <button type="button" class="strip-button primary" disabled={!prompt().trim()} onClick={start}>
                Run
              </button>
            </>
          }
        >
          <span role="status">{status()}</span>
          <Show
            when={!running()}
            fallback={
              <button type="button" class="strip-button" onClick={() => void store.stop()}>
                Stop
              </button>
            }
          >
            <button
              type="button"
              class="strip-button quiet"
              onClick={() => {
                setWriting(true);
                field?.focus();
              }}
            >
              Say something else
            </button>
            <button type="button" class="strip-button" onClick={start}>
              Run again
            </button>
          </Show>
        </Show>
      </footer>
    </aside>
  );
}
