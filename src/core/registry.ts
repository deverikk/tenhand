import { createSignal } from "solid-js";
import { toDisposable, type Disposable } from "./disposable";

export interface Identified {
  id: string;
}

export class Registry<T extends Identified> {
  private readonly items = new Map<string, T>();
  private readonly version = createSignal(0);

  constructor(readonly kind: string) {}

  register(item: T): Disposable {
    if (this.items.has(item.id)) {
      throw new Error(`${this.kind} "${item.id}" is already registered`);
    }
    this.items.set(item.id, item);
    this.bump();
    return toDisposable(() => {
      if (this.items.get(item.id) === item) {
        this.items.delete(item.id);
        this.bump();
      }
    });
  }

  get(id: string): T | undefined {
    this.version[0]();
    return this.items.get(id);
  }

  all(): T[] {
    this.version[0]();
    return [...this.items.values()];
  }

  private bump() {
    this.version[1]((v) => v + 1);
  }
}
