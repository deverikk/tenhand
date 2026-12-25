import { batch } from "solid-js";
import { createStore, produce } from "solid-js/store";
import type { ChannelEvent } from "./feature";
import type { Attachment, EndReason } from "./protocol";

/** A message written while Claude works. It is the user's to change until Claude reads it. */
export interface QueuedMessage {
  id: string;
  text: string;
  attachments: Attachment[];
  /** Waits for Claude to finish instead of being read after the current step. */
  held: boolean;
  /** Left over from a reply that ended early, so it only goes out when the user says so. */
  unsent: boolean;
}

export type EndedBy = "stopped" | "failed" | "closed";

export interface SessionQueue {
  messages: QueuedMessage[];
  /** Claude skips this message until the edit is done. */
  editing: string | null;
  endedBy: EndedBy;
}

export type SavedMessage = Pick<QueuedMessage, "id" | "text" | "held" | "attachments">;
type Outgoing = Pick<QueuedMessage, "id" | "text" | "attachments">;

export interface QueueHost {
  running(sessionId: string): boolean;
  /** Held up by a plan or spending limit, so nothing reads messages for now. */
  paused(sessionId: string): boolean;
  save(sessionId: string, messages: SavedMessage[]): void;
  /** Makes these the messages Claude reads after its current step. */
  hand(sessionId: string, messages: Outgoing[]): void;
  /** Stops the reply so a message can go first. */
  interrupt(sessionId: string): Promise<void>;
  /** How the session's last reply ended early. */
  endedBy(sessionId: string): EndedBy;
  /** Starts a reply to this message. */
  start(sessionId: string, message: Outgoing): void;
}

export type Group = "step" | "held" | "unsent";

export const groupOf = (message: QueuedMessage): Group => (message.unsent ? "unsent" : message.held ? "held" : "step");

export const inGroup = (messages: readonly QueuedMessage[], group: Group) =>
  messages.filter((message) => groupOf(message) === group);

const GROUPS: Group[] = ["step", "held", "unsent"];

/** The order the messages are listed in, which is also the order they go out in. */
const arranged = (messages: readonly QueuedMessage[]) => GROUPS.flatMap((group) => inGroup(messages, group));

/** Puts a message at a place in a group, which may be another group than it was in. */
export function placed(
  messages: readonly QueuedMessage[],
  id: string,
  group: "step" | "held",
  index: number,
): QueuedMessage[] {
  const moved = messages.find((message) => message.id === id);
  if (!moved) return [...messages];
  const others = messages.filter((message) => message.id !== id);
  const target = inGroup(others, group);
  target.splice(index, 0, { ...moved, held: group === "held", unsent: false });
  return GROUPS.flatMap((other) => (other === group ? target : inGroup(others, other)));
}

export function createQueues(host: QueueHost) {
  const [all, setAll] = createStore<Record<string, SessionQueue>>({});
  // Sessions with a Claude Code process that takes messages.
  const live = new Set<string>();
  const urgent = new Map<string, string>();

  const messagesOf = (id: string) => all[id]?.messages ?? [];

  const change = (id: string, edit: (queue: SessionQueue) => void) =>
    setAll(
      produce((queues) => {
        queues[id] ??= { messages: [], editing: null, endedBy: "stopped" };
        edit(queues[id]);
      }),
    );

  const save = (id: string) =>
    host.save(
      id,
      messagesOf(id).map(({ id, text, held, attachments }) => ({ id, text, held, attachments })),
    );

  const ready = (id: string, group: Group) =>
    inGroup(messagesOf(id), group).filter((message) => message.id !== all[id].editing);

  const take = (id: string, messageId: string) => {
    const message = messagesOf(id).find((other) => other.id === messageId);
    change(id, (queue) => (queue.messages = queue.messages.filter((other) => other.id !== messageId)));
    save(id);
    return message;
  };

  /** Hands waiting messages to a working Claude, or starts it on the next one when it's done. */
  const settle = (id: string) => {
    if (!all[id]) return;
    if (live.has(id)) {
      if (!urgent.has(id)) {
        host.hand(
          id,
          ready(id, "step").map(({ id, text, attachments }) => ({ id, text, attachments })),
        );
      }
      return;
    }
    if (host.running(id) || host.paused(id)) return;
    const next = ready(id, "step")[0] ?? ready(id, "held")[0];
    if (next) host.start(id, take(id, next.id)!);
  };

  const update = (id: string, edit: (queue: SessionQueue) => void) =>
    batch(() => {
      change(id, edit);
      save(id);
      settle(id);
    });

  const keepUnsent = (id: string, endedBy: EndedBy) =>
    change(id, (queue) => {
      if (queue.messages.some((message) => !message.unsent)) queue.endedBy = endedBy;
      for (const message of queue.messages) message.unsent = true;
    });

  const ended = (id: string, reason: EndReason, stopping: boolean) => {
    live.delete(id);
    const first = urgent.get(id);
    urgent.delete(id);
    if (!all[id] || host.paused(id)) return;
    if (first && reason !== "failed") {
      const message = take(id, first);
      if (message) return host.start(id, message);
    }
    // The limit was raised meanwhile, so the session goes on at once.
    if (reason === "limit") return;
    if (reason !== "completed") keepUnsent(id, reason);
    // The reply was done before Stop reached it, but Stop still means that nothing more goes out.
    else if (stopping) keepUnsent(id, "stopped");
    else settle(id);
  };

  return {
    messages: messagesOf,
    /** Goes on with what waits, once nothing holds the session up anymore. */
    settle,
    editing: (id: string) => all[id]?.editing ?? null,
    endedBy: (id: string) => all[id]?.endedBy ?? "stopped",

    load(saved: { sessionId: string; messages: SavedMessage[] }[]) {
      for (const { sessionId, messages } of saved) {
        change(sessionId, (queue) => {
          queue.messages = [...messages.map((message) => ({ ...message, unsent: true })), ...queue.messages];
          queue.endedBy = "closed";
        });
      }
    },

    /** Whether Claude's reading this message is left out of the chat, because it is stopped to read it again. */
    rereads: (id: string, messageIds: string[]) => messageIds.includes(urgent.get(id) ?? ""),

    /** `stopping` is whether Stop was pressed for the session the event is about. */
    handle(event: ChannelEvent, stopping = false) {
      if (event.type === "session.started") {
        live.add(event.payload.sessionId);
        settle(event.payload.sessionId);
      } else if (event.type === "session.messagesRead") {
        const { sessionId, messageIds } = event.payload;
        if (messageIds.includes(urgent.get(sessionId) ?? "") || !all[sessionId]) return;
        change(sessionId, (queue) => {
          queue.messages = queue.messages.filter((message) => !messageIds.includes(message.id));
        });
        save(sessionId);
      } else if (event.type === "session.ended") {
        ended(event.payload.sessionId, event.payload.reason, stopping);
      } else if (event.type === "sidecar.exited") {
        live.clear();
        urgent.clear();
        for (const id of Object.keys(all)) if (!host.paused(id)) keepUnsent(id, "failed");
      }
    },

    /** Keeps what waits for a reply that never got going, such as when its worktree couldn't be made. */
    keepStranded() {
      for (const id of Object.keys(all)) {
        const { editing, messages } = all[id];
        if (host.running(id) || live.has(id) || host.paused(id)) continue;
        if (messages.some((message) => !message.unsent && message.id !== editing)) {
          keepUnsent(id, host.endedBy(id));
        }
      }
    },

    add(
      id: string,
      text: string,
      held = false,
      attachments: Attachment[] = [],
      messageId: string = crypto.randomUUID(),
    ): string {
      const message = { id: messageId, text, attachments, held, unsent: false };
      update(id, (queue) => (queue.messages = arranged([...queue.messages, message])));
      return message.id;
    },

    remove: (id: string, messageId: string) =>
      update(id, (queue) => {
        queue.messages = queue.messages.filter((message) => message.id !== messageId);
        if (queue.editing === messageId) queue.editing = null;
      }),

    /** Puts a removed message back where it was. */
    restore: (id: string, message: QueuedMessage, index: number) =>
      update(id, (queue) => {
        const working = host.running(id) || live.has(id);
        queue.messages.splice(index, 0, { ...message, unsent: message.unsent || !working });
        queue.messages = arranged(queue.messages);
      }),

    place: (id: string, messageId: string, group: "step" | "held", index: number) =>
      update(id, (queue) => (queue.messages = placed(queue.messages, messageId, group, index))),

    /** Moves a message within its group. Returns its new place, counted from 1, or null when it's at the end. */
    move(id: string, messageId: string, by: -1 | 1): number | null {
      const message = messagesOf(id).find((other) => other.id === messageId);
      if (!message) return null;
      const group = inGroup(messagesOf(id), groupOf(message));
      const to = group.indexOf(message) + by;
      if (to < 0 || to >= group.length) return null;
      const other = group[to].id;
      update(id, (queue) => {
        const [from, target] = [messageId, other].map((wanted) => queue.messages.findIndex((m) => m.id === wanted));
        const [moved] = queue.messages.splice(from, 1);
        queue.messages.splice(target, 0, moved);
      });
      return to + 1;
    },

    edit: (id: string, messageId: string) => update(id, (queue) => (queue.editing = messageId)),
    stopEditing: (id: string) => update(id, (queue) => (queue.editing = null)),
    saveEdit: (id: string, messageId: string, text: string, attachments: Attachment[]) =>
      update(id, (queue) => {
        queue.editing = null;
        const message = queue.messages.find((other) => other.id === messageId);
        if (message) Object.assign(message, { text, attachments });
      }),

    /** Sends a message at once: what Claude is doing stops, and the rest stays in line. */
    async sendNow(id: string, messageId: string) {
      const stops = live.has(id);
      if (stops) urgent.set(id, messageId);
      update(id, (queue) => {
        if (queue.editing === messageId) queue.editing = null;
        queue.messages = placed(queue.messages, messageId, "step", 0);
      });
      if (!stops) return;
      try {
        await host.interrupt(id);
      } catch (error) {
        urgent.delete(id);
        settle(id);
        throw error;
      }
    },

    sendUnsent: (id: string) =>
      update(id, (queue) => {
        for (const message of queue.messages) message.unsent = false;
        queue.messages = arranged(queue.messages);
      }),
    removeUnsent: (id: string) => update(id, (queue) => (queue.messages = queue.messages.filter((m) => !m.unsent))),

    /** Takes the messages over as another window has them. */
    adopt: (id: string, queue: SessionQueue) => setAll(id, queue),
    state: (id: string): SessionQueue | undefined => all[id],
    forget: (id: string) => setAll(produce((queues) => void delete queues[id])),
  };
}

export type Queues = ReturnType<typeof createQueues>;

const allOf = (count: number) => (count === 1 ? "" : count === 2 ? " both" : " all");
export const sendLabel = (count: number) => `Send${allOf(count)}`;
export const removeLabel = (count: number) => `Remove${allOf(count)}`;

export const waitingLabel = (count: number) => `${count} ${count === 1 ? "message" : "messages"} waiting`;
export const unsentLabel = (count: number) => `${count} ${count === 1 ? "message" : "messages"} not sent`;

export const ENDED_BY: Record<EndedBy, string> = {
  stopped: "you stopped Claude",
  failed: "the reply failed",
  closed: "Tenhand was closed",
};
