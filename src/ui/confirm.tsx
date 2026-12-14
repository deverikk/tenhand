import { onMount } from "solid-js";
import { render } from "solid-js/web";
import { reducedMotion } from "./motion";
import "./Confirm.css";

export interface ConfirmOptions {
  title: string;
  body: string;
  action: string;
  danger?: boolean;
}

export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  const host = document.createElement("div");
  document.body.append(host);
  const returnTo = document.activeElement as HTMLElement | null;

  return new Promise((resolve) => {
    let dialog!: HTMLDivElement;
    const answer = (sure: boolean) => {
      resolve(sure);
      returnTo?.focus();
      const leave = () => {
        dispose();
        host.remove();
      };
      if (reducedMotion()) return leave();
      host.firstElementChild?.classList.add("leaving");
      dialog.addEventListener("animationend", leave, { once: true });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        answer(false);
      } else if (e.key === "Tab") {
        const buttons = [...dialog.querySelectorAll<HTMLElement>("button")];
        const index = buttons.indexOf(document.activeElement as HTMLElement);
        const next = buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length];
        e.preventDefault();
        next?.focus();
      }
    };

    const dispose = render(() => {
      let cancel!: HTMLButtonElement;
      onMount(() => cancel.focus());
      return (
        <div class="confirm-layer" onKeyDown={onKeyDown}>
          <div class="confirm-scrim" onPointerDown={() => answer(false)} />
          <div
            class="confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-body"
            ref={dialog}
          >
            <h2 id="confirm-title">{options.title}</h2>
            <p id="confirm-body">{options.body}</p>
            <div class="confirm-foot">
              <button type="button" class="confirm-cancel" ref={cancel} onClick={() => answer(false)}>
                Cancel
              </button>
              <button
                type="button"
                class="confirm-action"
                classList={{ danger: options.danger }}
                onClick={() => answer(true)}
              >
                {options.action}
              </button>
            </div>
          </div>
        </div>
      );
    }, host);
  });
}
