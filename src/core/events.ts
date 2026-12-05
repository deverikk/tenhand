import { toDisposable, type Disposable } from "./disposable";

// Features add their own events via declaration merging on this interface.
export interface EventMap {
  "app.ready": { features: string[] };
}

export type EventType = keyof EventMap;
export interface NavarchEvent<K extends EventType = EventType> {
  type: K;
  v: number;
  ts: number;
  payload: EventMap[K];
}

type Handler<K extends EventType> = (event: NavarchEvent<K>) => void;

class EventBus {
  private readonly handlers = new Map<EventType, Set<Handler<any>>>();
  private readonly anyHandlers = new Set<Handler<EventType>>();

  on<K extends EventType>(type: K, handler: Handler<K>): Disposable {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(handler);
    return toDisposable(() => set.delete(handler));
  }

  onAny(handler: Handler<EventType>): Disposable {
    this.anyHandlers.add(handler);
    return toDisposable(() => this.anyHandlers.delete(handler));
  }

  emit<K extends EventType>(type: K, payload: EventMap[K], v = 1): void {
    const event: NavarchEvent<K> = { type, v, ts: Date.now(), payload };
    for (const h of [...(this.handlers.get(type) ?? []), ...this.anyHandlers]) {
      try {
        h(event);
      } catch (err) {
        console.error(`[events] handler for "${type}" threw`, err);
      }
    }
  }
}

export const events = new EventBus();
