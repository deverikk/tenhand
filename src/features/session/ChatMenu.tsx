import { createSignal, Show } from "solid-js";
import { addedItems, executeCommand, ownWindow } from "../../core";
import { chatDetail } from "./chatDetail";
import { DETAIL_NAMES, DETAILS, type Detail } from "./folding";
import { SessionMenu } from "./SessionMenu";

const DETAIL_NOTES: Record<Detail, string> = {
  summary: "Answers",
  normal: "Steps in a line",
  everything: "All steps",
};

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
  </svg>
);

export function ChatMenu(props: { sessionId: string; canExport: boolean; onFind(): void; onHandOff?(): void }) {
  let button!: HTMLButtonElement;
  const [at, setAt] = createSignal<{ x: number; y: number } | null>(null);
  const open = () => {
    const box = button.getBoundingClientRect();
    setAt(at() ? null : { x: box.left, y: box.bottom + 6 });
  };
  return (
    <>
      <button
        type="button"
        class="header-button"
        ref={button}
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={!!at()}
        data-tip="More"
        onClick={open}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.2" />
        </svg>
      </button>
      <Show when={at()}>
        {(place) => (
          <SessionMenu
            label="More"
            at={place()}
            trigger={button}
            actions={[
              {
                label: "Find in this chat",
                icon: icon("M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM10.5 10.5l3 3"),
                shortcut: "Ctrl+F",
                run: () => props.onFind(),
              },
              ...DETAILS.map((detail, index) => ({
                label: DETAIL_NAMES[detail],
                note: DETAIL_NOTES[detail],
                heading: index ? undefined : "How much to show",
                checked: chatDetail.of(props.sessionId) === detail,
                run: () => chatDetail.set(props.sessionId, detail),
              })),
              {
                label: "Use this for new sessions",
                disabledReason: chatDetail.of(props.sessionId) === chatDetail.usual() ? "It is already" : undefined,
                run: () => chatDetail.setUsual(chatDetail.of(props.sessionId)),
              },
              ...(ownWindow
                ? []
                : [
                    {
                      label: "Open in its own window",
                      separated: true,
                      icon: icon("M6.5 4H3v9h9V9.5M8.5 3H13v4.5M13 3 7.5 8.5"),
                      disabledReason: props.canExport ? undefined : "There is nothing in it yet",
                      run: () => void executeCommand("session.openWindow", { sessionId: props.sessionId }),
                    },
                  ]),
              {
                label: "Hand off to a fresh session…",
                separated: !!ownWindow,
                icon: icon("M3 8h9M8.5 4.5 12 8l-3.5 3.5"),
                disabledReason: props.onHandOff ? undefined : "There is nothing to hand off",
                run: () => props.onHandOff?.(),
              },
              {
                label: "Export…",
                icon: icon("M8 9.5v-7M5.5 5 8 2.5 10.5 5M3 9.5v4h10v-4"),
                disabledReason: props.canExport ? undefined : "There is nothing in it yet",
                run: () => void executeCommand("session.export", { sessionId: props.sessionId }),
              },
              ...addedItems("chat", { sessionId: props.sessionId }),
            ]}
            onClose={(refocus) => {
              setAt(null);
              if (refocus) button.focus();
            }}
          />
        )}
      </Show>
    </>
  );
}
