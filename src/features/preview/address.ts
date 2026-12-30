const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;

/** What typing `input` in the address bar opens, or null when it is not an address. */
export function resolveAddress(input: string, current: string | null): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  if (text.startsWith("/")) {
    if (!current || !URL.canParse(current)) return null;
    return new URL(text, current).toString();
  }
  if (/^https?:\/\//i.test(text)) return URL.canParse(text) ? text : null;
  if (LOCAL.test(text)) return `http://${text}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/|$)/.test(text)) return `https://${text}`;
  return null;
}

export const isLocal = (url: string) =>
  URL.canParse(url) && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);

/** The scheme, host and port of a web address, or null for anything else. */
export function originOf(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { protocol, origin } = new URL(url);
  return protocol === "https:" || protocol === "http:" ? origin : null;
}

export const bare = (url: string) => url.replace(/[?#].*$/, "");

export interface Device {
  id: "responsive" | "phone" | "tablet" | "laptop";
  label: string;
  width: number;
  height: number;
  phone: boolean;
}

export const DEVICES: Device[] = [
  { id: "responsive", label: "Responsive", width: 0, height: 0, phone: false },
  { id: "phone", label: "Phone", width: 390, height: 844, phone: true },
  { id: "tablet", label: "Tablet", width: 768, height: 1024, phone: false },
  { id: "laptop", label: "Laptop", width: 1280, height: 800, phone: false },
];

export interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
  /** How much the page is shrunk to fit the pane. */
  scale: number;
  /** The size the page lays out at. */
  page: { width: number; height: number };
}

/** Where the preview is in the window, in physical pixels. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ROOM = { width: 1280, height: 800 };
const BESIDE = 10_000;

/**
 * A place left of everything the window shows. A hidden webview draws nothing, so one Claude uses
 * while you look at something else is moved there instead, at the size it had or its device has.
 */
export function awayBounds(
  device: Device,
  rotated: boolean,
  lastRoom: { width: number; height: number } | null,
  scale: number,
): Bounds {
  const { page } = device.id === "responsive" ? { page: lastRoom ?? ROOM } : frame(device, rotated, Infinity, Infinity);
  const width = Math.round(page.width * scale);
  return { x: -width - BESIDE, y: 0, width, height: Math.round(page.height * scale) };
}

/** Where the page sits inside a pane of `width` × `height`: filling it, or a fixed size centred and shrunk to fit. */
export function frame(device: Device, rotated: boolean, width: number, height: number): Frame {
  if (device.id === "responsive") {
    return { left: 0, top: 0, width, height, scale: 1, page: { width: Math.round(width), height: Math.round(height) } };
  }
  const page = rotated
    ? { width: device.height, height: device.width }
    : { width: device.width, height: device.height };
  const scale = Math.min(1, width / page.width, height / page.height);
  const shown = { width: page.width * scale, height: page.height * scale };
  return {
    left: (width - shown.width) / 2,
    top: (height - shown.height) / 2,
    ...shown,
    scale,
    page,
  };
}
