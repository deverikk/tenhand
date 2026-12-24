import { createSignal, onCleanup, Show } from "solid-js";
import { AllowIcon } from "../../ui/commandIcons";
import { copyReply, plainText } from "./replyCopy";
import { CopyIcon, MessageTime } from "./Resend";
import { SessionMenu } from "./SessionMenu";

const SHOWN_FOR = 2000;

/** Under a reply: a click copies it with its formatting, a right-click offers other ways. */
export function CopyReply(props: { reply: string; prompt: string; at?: number }) {
  let button!: HTMLButtonElement;
  const [menu, setMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [said, setSaid] = createSignal("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  const run = async (copy: () => Promise<void>) => {
    clearTimeout(timer);
    try {
      await copy();
      setSaid("Copied");
    } catch (error) {
      console.error("[session] could not copy a reply", error);
      setSaid("Couldn't copy it");
    }
    timer = setTimeout(() => setSaid(""), SHOWN_FOR);
  };
  const text = (value: string) => () => navigator.clipboard.writeText(value);

  return (
    <div class="message-tools reply-tools" classList={{ shown: !!menu() || !!said() }}>
      <button
        ref={button}
        type="button"
        aria-label="Copy reply"
        data-tip={said() || "Copy reply. Right-click for more"}
        onClick={() => void run(() => copyReply(props.reply))}
        onContextMenu={(e) => {
          e.preventDefault();
          const box = button.getBoundingClientRect();
          setMenu(e.clientX ? { x: e.clientX, y: e.clientY } : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <Show when={said() === "Copied"} fallback={<CopyIcon />}>
          <AllowIcon />
        </Show>
      </button>
      <Show when={props.at}>{(at) => <MessageTime at={at()} />}</Show>
      <span class="visually-hidden" role="status">
        {said()}
      </span>
      <Show when={menu()}>
        {(at) => (
          <SessionMenu
            label="Copy reply"
            at={at()}
            trigger={button}
            actions={[
              { label: "Copy with formatting", run: () => void run(() => copyReply(props.reply)) },
              { label: "Copy as Markdown", run: () => void run(text(props.reply)) },
              { label: "Copy as plain text", run: () => void run(text(plainText(props.reply))) },
              {
                label: "Copy with your message",
                separated: true,
                run: () => void run(text(`> ${props.prompt.replace(/\n/g, "\n> ")}\n\n${props.reply}`)),
              },
            ]}
            onClose={(refocus) => {
              setMenu(null);
              if (refocus) button.focus();
            }}
          />
        )}
      </Show>
    </div>
  );
}
