import { sessionFailure, sessionPaused, sessionSleeping, sessionStatus } from "../session";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createRoot } from "solid-js";
import { activePage, executeCommand, ownWindows, toDisposable, type Feature } from "../../core";
import type { SessionSummary } from "../session/history";
import type { PermissionRequest } from "../session/protocol";
import type { RespondPermission } from "../session/feature";
import { decodeTarget, encodeTarget, type GithubNotification } from "../github/githubEvents";
import { createInAppToasts, type InAppToast } from "./inApp";
import { Bell, BellIcon } from "./InboxPanel";
import { createInbox, shortAgo, type Entry, type NewEntry } from "./inbox";
import { NotificationsSection } from "./NotificationsSection";
import { deliver, preferences } from "./preferences";
import { createReminders, type Waiting } from "./reminders";
import { ToastStack } from "./ToastStack";
import { commandTarget, decodeCommand, type Notice } from "./notice";
import {
  failedToast,
  finishedToast,
  newRun,
  groupReminder,
  permissionToast,
  reminderToast,
  replyInput,
  toastPlace,
  toldByClaude,
  toldToast,
  track,
  type PermissionToastText,
  type Run,
  type ToastPlace,
  type ToastText,
} from "./toasts";

type Session = Pick<SessionSummary, "title" | "folder">;

declare module "../../core/events" {
  interface EventMap {
    "notifications.post": Notice;
  }
}

// A board card's session is announced by the board, so it isn't announced twice.
const ownedByCard = (sessionId: string) =>
  executeCommand<boolean>("board.ownsSession", { sessionId }).catch(() => false);
const fixesPull = (sessionId: string) =>
  executeCommand<boolean>("github.speaksForSession", { sessionId }).catch(() => false);

// The Loops page tells what each of its sessions did, so not every one is news.
const startedByLoop = (sessionId: string) =>
  executeCommand<boolean>("loops.ownsSession", { sessionId }).catch(() => false);

// The session that started it gets a note, and may still have something to say itself.
const reportsBack = (sessionId: string) =>
  executeCommand<boolean>("session.reportsBack", { sessionId }).catch(() => false);

const TICK_MS = 15_000;
// Stands for the toast that names several sessions, in place of a request.
const GROUP = "waiting";

export const notificationsFeature: Feature = {
  id: "notifications",
  activate(ctx) {
    const runs = new Map<string, Run>();
    const waiting = new Map<string, PermissionRequest>();
    const reminders = createReminders();
    const { inApp, inbox } = createRoot((dispose) => {
      ctx.track(toDisposable(dispose));
      return {
        inApp: createInAppToasts(),
        inbox: createInbox({
          list: () => invoke<Entry[]>("list_notifications"),
          add: (notification: NewEntry) => invoke<Entry>("add_notification", { notification }),
          read: (ids: number[]) => invoke("read_notifications", { ids }),
        }),
      };
    });
    const open = (sessionId: string) => executeCommand("session.show", { sessionId });
    const report = (done: Promise<unknown>) =>
      done.catch((error) => console.error("[notifications] could not record or show a notification", error));

    async function lookUp(sessionId: string): Promise<[ToastPlace, Session]> {
      const [visible, sessions] = await Promise.all([
        executeCommand<boolean>("session.isVisible", { sessionId }),
        executeCommand<SessionSummary[]>("session.list"),
      ]);
      const focused = document.hasFocus() || (visible && ownWindows.focused() !== null);
      const session = sessions.find((s) => s.id === sessionId) ?? { title: null, folder: null };
      return [toastPlace(sessionId, focused, visible ? sessionId : null), session];
    }

    async function toast(
      where: ToastPlace,
      sessionId: string,
      kind: Exclude<InAppToast["kind"], "address" | "github" | "card" | "limit">,
      text: ToastText & Partial<Pick<PermissionToastText, "approvable" | "reply">>,
      from: { requestId?: string; target?: string; actions?: InAppToast["actions"] } = {},
    ) {
      const preference = preferences.value().events[kind];
      const place = deliver(where, preference.delivery);
      if (place === "none") return;
      if (place === "app") {
        const approvable = Boolean(text.approvable) && preferences.value().approveFromToast;
        inApp.add({ ...text, approvable, sessionId, kind, ...from });
        if (preference.sound) await invoke("play_sound");
      } else {
        const answerable = preferences.value().approveFromToast;
        await invoke("show_toast", {
          toast: {
            ...text,
            ...from,
            sessionId,
            approvable: Boolean(text.approvable) && answerable,
            reply: answerable ? text.reply : undefined,
            dismissible: kind === "finished",
            sound: preference.sound,
          },
        });
      }
    }

    const reviewOf = (sessionId: string, run: Run) => {
      const show = commandTarget({ command: "session.show", args: { sessionId } });
      const review = commandTarget({ command: "session.review", args: { sessionId } });
      const action = run.changed.size ? { label: "Review", target: review } : { label: "Open", target: show };
      return { target: show, actions: [action] };
    };

    async function reply(sessionId: string, requestId: string, option: number | null, text: string) {
      const request = waiting.get(requestId);
      const input = request && replyInput(request, option, text);
      if (!input) return open(sessionId);
      try {
        await executeCommand("session.respondPermission", {
          sessionId,
          requestId,
          decision: "allow",
          input,
        } satisfies RespondPermission);
      } catch (error) {
        await open(sessionId);
        throw error;
      }
    }

    async function asked(request: Parameters<typeof permissionToast>[1]) {
      const [place, session] = await lookUp(request.sessionId);
      // The request may have been answered, or its run ended, while the session was looked up.
      if (!waiting.has(request.requestId)) return;
      reminders.add(request.requestId, request.sessionId, Date.now());
      if (request.toolName === "ExitPlanMode" && (await ownedByCard(request.sessionId))) return;
      const text = permissionToast(session, request);
      inbox.ask({ ...text, requestId: request.requestId, sessionId: request.sessionId, at: Date.now() });
      await toast(place, request.sessionId, "permission", text, { requestId: request.requestId });
    }

    const takeDown = (requestId: string) => {
      inApp.answered(requestId);
      return invoke("remove_toast", { requestId });
    };

    async function remind() {
      const { remindAfter, events } = preferences.value();
      const focused = document.hasFocus() || ownWindows.focused() !== null;
      const { delivery } = events.permission;
      // Reminders shown only in Tenhand wait until it is in front again.
      if (!waiting.size || delivery === "off" || (delivery === "app" && !focused)) return;
      const ids = [...new Set([...waiting.values()].map((request) => request.sessionId))];
      const seen = await Promise.all(
        ids.map((sessionId) => executeCommand<boolean>("session.isVisible", { sessionId })),
      );
      const looking = (sessionId: string) => focused && Boolean(seen[ids.indexOf(sessionId)]);
      const due = reminders.due(Date.now(), remindAfter, looking);
      if (due.length) await bringUp(due, focused ? "app" : "windows");
    }

    async function bringUp(due: Waiting[], place: ToastPlace) {
      const sessions = await executeCommand<SessionSummary[]>("session.list");
      const still = due.filter(({ requestId }) => waiting.has(requestId));
      if (!still.length) return;
      const named = still.map(({ sessionId, at }) => ({
        session: sessions.find((one) => one.id === sessionId) ?? { title: null, folder: null },
        waited: shortAgo(at, Date.now()),
      }));
      const [first] = still;
      await takeDown(GROUP);
      if (still.length === 1) {
        inApp.answered(first.requestId);
        const text = reminderToast(named[0].session, waiting.get(first.requestId)!, named[0].waited);
        return toast(place, first.sessionId, "permission", text, { requestId: first.requestId });
      }
      const covered = new Set(still.map(({ sessionId }) => sessionId));
      for (const [requestId, { sessionId }] of waiting) if (covered.has(sessionId)) await takeDown(requestId);
      await toast(place, first.sessionId, "permission", groupReminder(named), { requestId: GROUP });
    }
    const ticking = setInterval(() => report(remind()), TICK_MS);
    ctx.track(toDisposable(() => clearInterval(ticking)));

    async function near(notice: { title: string; body: string }) {
      const { delivery, sound } = preferences.value().events.limit;
      if (delivery === "off") return;
      const focused = document.hasFocus() || ownWindows.focused() !== null;
      // The strip above the message box already says it there.
      const said = focused && activePage.get() === null;
      const target = commandTarget({ command: "usage.show" });
      await inbox.add({ sessionId: null, kind: "finished", ...notice, read: said, target });
      const place = said ? "none" : deliver(focused ? "app" : "windows", delivery);
      if (place === "none") return;
      const text = { ...notice, urgent: false, target, actions: [{ label: "Usage", target }] };
      if (place === "windows") return invoke("show_toast", { toast: { ...text, sound, dismissible: true } });
      inApp.add({ ...text, sessionId: "", kind: "limit" });
      if (sound) await invoke("play_sound");
    }
    ctx.track(ctx.events.on("plan.near", ({ payload }) => report(Promise.resolve(near(payload)))));

    async function finished(sessionId: string, run: Run) {
      if (sessionSleeping(sessionId)) return;
      if ((await ownedByCard(sessionId)) || (await fixesPull(sessionId)) || (await startedByLoop(sessionId))) return;
      if (await reportsBack(sessionId)) return;
      const [place, session] = await lookUp(sessionId);
      const text = finishedToast(session, run);
      await inbox.add({ sessionId, kind: "finished", title: text.title, body: text.body, read: place === "none" });
      await toast(place, sessionId, "finished", text, reviewOf(sessionId, run));
    }

    async function told(sessionId: string, said: string) {
      const [place, session] = await lookUp(sessionId);
      const text = toldToast(session, said);
      await inbox.add({ sessionId, kind: "finished", title: text.title, body: text.body, read: place === "none" });
      await toast(place, sessionId, "finished", text);
    }

    async function limited(sessionId: string, run: Run) {
      const [place, session] = await lookUp(sessionId);
      const text = { ...finishedToast(session, run), body: "Stopped at its spending limit. Raise it to go on." };
      await inbox.add({ sessionId, kind: "finished", title: text.title, body: text.body, read: place === "none" });
      await toast(place, sessionId, "finished", text, reviewOf(sessionId, run));
    }

    async function failed(sessionId: string, error?: string) {
      if (sessionPaused(sessionId) || (await fixesPull(sessionId))) return;
      const [place, session] = await lookUp(sessionId);
      const text = failedToast(session, sessionFailure(sessionId) ?? error);
      await inbox.add({ sessionId, kind: "failed", title: text.title, body: text.body, read: place === "none" });
      await toast(place, sessionId, "failed", text);
    }

    const openTarget = (raw: string) => {
      const target = decodeTarget(raw);
      if (target) return executeCommand("github.openPull", target);
      const run = decodeCommand(raw);
      if (run) return executeCommand(run.command, run.args);
    };

    async function posted(notice: Notice) {
      const sessionId = notice.sessionId ?? "";
      const [where] = await lookUp(sessionId);
      const target = commandTarget(notice.open);
      const kind = notice.kind === "failed" ? "failed" : "finished";
      await inbox.add({
        sessionId: notice.sessionId,
        kind,
        title: notice.title,
        body: notice.body,
        read: where === "none",
        target,
      });
      if (notice.inboxOnly) return;
      const preference = preferences.value().events[notice.kind];
      const place = deliver(where, preference.delivery);
      const sound = preference.sound && !notice.silent;
      if (place === "none") return;
      const text = { title: notice.title, body: notice.body, urgent: notice.urgent };
      const actions = notice.actions.map((action) => ({ label: action.label, target: commandTarget(action) }));
      if (place === "app") {
        inApp.add({ ...text, sessionId, kind: "card", target, actions, aboutApp: notice.aboutApp });
        if (sound) await invoke("play_sound");
      } else {
        await invoke("show_toast", {
          toast: { ...text, sessionId, target, actions, sound },
        });
      }
    }
    ctx.track(ctx.events.on("notifications.post", ({ payload }) => report(posted(payload))));

    const URGENT_GITHUB = new Set<GithubNotification["kind"]>(["checksFailed", "conflict"]);
    async function github(notice: GithubNotification) {
      const preference = preferences.value().github[notice.kind];
      if (preference.mode === "off") return;
      const target = encodeTarget(notice.target);
      await inbox.add({
        sessionId: null,
        kind: "github",
        title: notice.title,
        body: notice.body,
        read: notice.viewing,
        target,
      });
      if (preference.mode === "silent" || notice.viewing) return;
      const text = { title: notice.title, body: notice.body, urgent: URGENT_GITHUB.has(notice.kind) };
      if (document.hasFocus()) {
        inApp.add({ ...text, sessionId: "", kind: "github", target });
        if (preference.sound) await invoke("play_sound");
      } else {
        await invoke("show_toast", { toast: { ...text, target, sound: preference.sound } });
      }
    }
    ctx.track(ctx.events.on("github.notify", ({ payload }) => report(github(payload))));

    report(inbox.load());

    ctx.registerOverlay({
      id: "notifications.toasts",
      component: () =>
        ToastStack({
          toasts: inApp,
          onOpen(toast) {
            if (toast.target) {
              inApp.dismiss(toast.id);
              return openTarget(toast.target);
            }
            if (toast.kind !== "address" || !toast.url) return open(toast.sessionId);
            inApp.dismiss(toast.id);
            void executeCommand("terminal.openPreview", { url: toast.url }).catch((error) =>
              console.error("[notifications] could not open the preview", error),
            );
          },
          onAction(toast, target) {
            inApp.dismiss(toast.id);
            report(Promise.resolve(openTarget(target)));
          },
          onDecide: (toast, decision) =>
            toast.requestId &&
            report(
              executeCommand("session.respondPermission", {
                sessionId: toast.sessionId,
                requestId: toast.requestId,
                decision,
              } satisfies RespondPermission),
            ),
          onReply: (toast, option, text) =>
            toast.requestId && report(Promise.resolve(reply(toast.sessionId, toast.requestId, option, text))),
        }),
    });

    ctx.registerTitleBarItem({
      id: "notifications.bell",
      component: () =>
        Bell({
          inbox,
          actions: {
            open: (sessionId) => void open(sessionId),
            openTarget: (target) => void report(Promise.resolve(openTarget(target))),
            settings: () =>
              void executeCommand("settings.open", { section: "notifications" }).catch((error) =>
                console.error("[notifications] could not open settings", error),
              ),
            respond: (request, decision) =>
              void report(
                executeCommand("session.respondPermission", {
                  sessionId: request.sessionId,
                  requestId: request.requestId,
                  decision,
                } satisfies RespondPermission),
              ),
          },
        }),
    });

    ctx.registerSettingsSection({
      id: "notifications",
      title: "Notifications",
      description: "Toast: a Windows toast when Tenhand isn’t in front, a small in-app one when it is.",
      icon: BellIcon,
      order: 60,
      keywords: [
        "toast",
        "sound",
        "alert",
        "permission",
        "approve",
        "answer",
        "question",
        "reply",
        "finished",
        "failed",
        "in app",
        "github",
        "checks",
        "review",
        "comment",
        "merge",
        "conflict",
        "remind",
        "waiting",
        "plan limit",
        "usage",
        "percent",
      ],
      component: NotificationsSection,
    });

    const opened = listen<string>("notifications://open", ({ payload: sessionId }) => open(sessionId));
    ctx.track(toDisposable(() => void opened.then((stop) => stop())));
    const targeted = listen<string>("notifications://target", ({ payload }) => openTarget(payload));
    ctx.track(toDisposable(() => void targeted.then((stop) => stop())));
    const answered = listen<{ sessionId: string; requestId: string; option: number | null; text: string }>(
      "notifications://answer",
      ({ payload }) =>
        report(Promise.resolve(reply(payload.sessionId, payload.requestId, payload.option, payload.text))),
    );
    ctx.track(toDisposable(() => void answered.then((stop) => stop())));

    ctx.track(
      ctx.events.on("plan.limit", ({ payload: notice }) =>
        report(inbox.add({ sessionId: null, kind: notice.kind, title: notice.title, body: notice.body, read: false })),
      ),
    );

    ctx.track(
      ctx.events.on("terminal.address", ({ payload: { sessionId, url, branch } }) =>
        inApp.add({
          sessionId,
          kind: "address",
          url,
          title: "Dev server ready",
          urgent: false,
          body: branch ? `${url} · ${branch}` : url,
        }),
      ),
    );

    ctx.track(
      ctx.events.on("session.viewed", ({ payload: { sessionId } }) => {
        if (!sessionId) return;
        inApp.forSession(sessionId);
        report(inbox.readSession(sessionId));
      }),
    );

    ctx.track(
      ctx.events.on("sidecar.event", ({ payload: event }) => {
        switch (event.type) {
          case "session.started":
            runs.set(event.payload.sessionId, newRun());
            break;
          case "session.message": {
            const { sessionId, message } = event.payload;
            const run = runs.get(sessionId);
            if (run) track(run, message);
            for (const said of toldByClaude(message)) report(told(sessionId, said));
            break;
          }
          case "permission.requested":
            waiting.set(event.payload.requestId, event.payload);
            report(asked(event.payload));
            break;
          case "permission.settled":
            waiting.delete(event.payload.requestId);
            inApp.answered(event.payload.requestId);
            inbox.settled(event.payload.requestId);
            reminders.settled(event.payload.requestId);
            report(takeDown(GROUP));
            break;
          case "session.ended": {
            const { sessionId, reason, error } = event.payload;
            const run = runs.get(sessionId);
            runs.delete(sessionId);
            for (const [requestId, owner] of waiting) if (owner.sessionId === sessionId) waiting.delete(requestId);
            inApp.ended(sessionId);
            inbox.ended(sessionId);
            reminders.ended(sessionId);
            if (!run) break;
            // Not done yet when it goes on with a message that was waiting.
            if (reason === "completed" && !sessionStatus(sessionId)) report(finished(sessionId, run));
            // It goes on by itself when the limit was raised meanwhile.
            else if (reason === "limit" && sessionStatus(sessionId) !== "running") report(limited(sessionId, run));
            else if (reason === "failed") report(failed(sessionId, error));
            break;
          }
          case "sidecar.exited":
            runs.clear();
            waiting.clear();
            reminders.clear();
            report(takeDown(GROUP));
            inApp.dropPermissions();
            inbox.dropAsking();
            break;
        }
      }),
    );
  },
};
