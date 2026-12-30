import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFollowScroll } from "./scroll";

const END = 900;
let frames: (() => void)[] = [];
const frame = () => frames.splice(0).forEach((run) => run());

function chatAtEnd() {
  const chat = { scrollTop: END, scrollHeight: 1000, clientHeight: 100 };
  const scroll = createFollowScroll();
  scroll.ref(chat as HTMLElement);
  scroll.jumpToEnd();
  chat.scrollTop = END;
  return { chat, scroll };
}

describe("letting go of the end of a chat", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    frames = [];
    vi.unstubAllGlobals();
  });

  it("isn't undone by the late scroll event of the jump before it", () => {
    const { chat, scroll } = chatAtEnd();
    scroll.letGo();
    scroll.handlers.onScroll();
    expect(scroll.pinned()).toBe(false);
    chat.scrollTop = 200;
    frame();
    frame();
    scroll.handlers.onScroll();
    expect(scroll.pinned()).toBe(false);
  });

  it("follows the end again when that is where it went", () => {
    const { scroll } = chatAtEnd();
    scroll.letGo();
    frame();
    frame();
    expect(scroll.pinned()).toBe(true);
  });
});
