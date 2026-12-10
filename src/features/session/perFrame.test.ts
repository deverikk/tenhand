import { createRoot, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { perFrame } from "./perFrame";

const frames: FrameRequestCallback[] = [];
vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
vi.stubGlobal("cancelAnimationFrame", (id: number) => {
  if (id) frames[id - 1] = () => {};
});

const nextFrame = () => frames.splice(0).forEach((callback) => callback(0));

afterEach(() => void frames.splice(0));

const setup = () =>
  createRoot((dispose) => {
    const [text, setText] = createSignal("");
    return { setText, shown: perFrame(text), dispose };
  });

describe("perFrame", () => {
  it("shows only the latest text once per frame", () => {
    const { setText, shown } = setup();
    setText("Hel");
    setText("Hello");
    setText("Hello there");
    expect(shown()).toBe("");
    expect(frames).toHaveLength(1);
    nextFrame();
    expect(shown()).toBe("Hello there");
  });

  it("clears at once when the text is emptied", () => {
    const { setText, shown } = setup();
    setText("Hello");
    nextFrame();
    setText("Hello again");
    setText("");
    expect(shown()).toBe("");
    nextFrame();
    expect(shown()).toBe("");
  });

  it("stops waiting for a frame once disposed", () => {
    const { setText, shown, dispose } = setup();
    setText("Hello");
    dispose();
    nextFrame();
    expect(shown()).toBe("");
  });
});
