import { createRoot, createSignal } from "solid-js";
import { storedSettings } from "../../core";
import { NO_FILTER, parseSessionOrders, type SessionFilter, type SessionSort } from "./sessionFilter";

const orders = storedSettings("tenhand.session.orders", parseSessionOrders);

/** What the session list shows and in which order. A filter is forgotten when Tenhand closes, an order isn't. */
export const listView = createRoot(() => {
  const [filter, setFilter] = createSignal<SessionFilter>(NO_FILTER);
  return {
    filter,
    setFilter,
    order: (place: string): SessionSort | null => orders.value().orders[place] ?? null,
    setOrder(place: string, sort: SessionSort | null) {
      const { [place]: _, ...rest } = orders.value().orders;
      orders.update({ orders: sort ? { ...rest, [place]: sort } : rest });
    },
  };
});
