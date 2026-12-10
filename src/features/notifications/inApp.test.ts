import { createRoot } from "solid-js";
import { describe, expect, it } from "vitest";
import { createInAppToasts, type InAppToast } from "./inApp";

const setup = () => createRoot(createInAppToasts);

const finished = (sessionId: string): Omit<InAppToast, "id"> => ({
  sessionId,
  kind: "finished",
  title: `${sessionId} finished`,
  body: "",
  urgent: false,
});

const asking = (sessionId: string, requestId: string): Omit<InAppToast, "id"> => ({
  sessionId,
  kind: "permission",
  requestId,
  title: `${sessionId} needs your OK`,
  body: "",
  urgent: true,
});

const titles = (toasts: ReturnType<typeof setup>) => toasts.list().map((t) => t.title);

describe("in-app toasts", () => {
  it("drops the oldest finished toast first and keeps waiting permissions", () => {
    const toasts = setup();
    toasts.add(asking("a", "r1"));
    toasts.add(finished("b"));
    toasts.add(finished("c"));
    toasts.add(finished("d"));
    expect(titles(toasts)).toEqual(["a needs your OK", "c finished", "d finished"]);
  });

  it("clears a session's toasts once you open it", () => {
    const toasts = setup();
    toasts.add(asking("a", "r1"));
    toasts.add(finished("b"));
    toasts.forSession("a");
    expect(titles(toasts)).toEqual(["b finished"]);
  });

  it("removes a permission toast when it is answered or its run ends", () => {
    const toasts = setup();
    toasts.add(asking("a", "r1"));
    toasts.add(asking("b", "r2"));
    toasts.add(finished("b"));
    toasts.answered("r1");
    toasts.ended("b");
    expect(titles(toasts)).toEqual(["b finished"]);
  });

  it("drops every permission toast when the connection is lost", () => {
    const toasts = setup();
    toasts.add(asking("a", "r1"));
    toasts.add(finished("b"));
    toasts.add(asking("c", "r2"));
    toasts.dropPermissions();
    expect(titles(toasts)).toEqual(["b finished"]);
  });

  it("dismisses one toast", () => {
    const toasts = setup();
    toasts.add(finished("a"));
    toasts.add(finished("b"));
    toasts.dismiss(toasts.list()[0].id);
    expect(titles(toasts)).toEqual(["b finished"]);
  });
});
