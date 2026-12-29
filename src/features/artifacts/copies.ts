import { invoke } from "@tauri-apps/api/core";
import { storedSettings } from "../../core";
import { askConfirm } from "../../ui/confirm";
import { copyPicture } from "../session/diagramFiles";
import { readArtifact } from "./artifacts";
import { findCharset } from "./csv";
import { kindOf } from "./kinds";
import { pageOf } from "./react";
import { singleFile } from "./singleFile";
import { openTable } from "./tableClient";

export interface Chosen {
  cwd: string;
  name: string;
  /** The older version on screen, or nothing for the file as it is. */
  version?: { id: number; number: number };
}

const outside = storedSettings("tenhand.artifacts", (raw): { openedOutside: boolean } => {
  try {
    return { openedOutside: JSON.parse(raw ?? "{}")?.openedOutside === true };
  } catch {
    return { openedOutside: false };
  }
});

const read = ({ cwd, name, version }: Chosen) => readArtifact(cwd, name, version?.id);

async function whole(chosen: Chosen): Promise<ArrayBuffer> {
  const bytes = await read(chosen);
  const { kind } = kindOf(chosen.name);
  if (kind === "react") {
    const page = await pageOf(chosen.name, new TextDecoder().decode(bytes));
    return new TextEncoder().encode(page).buffer;
  }
  if (kind !== "html") return bytes;
  return (await singleFile(bytes, (name) => readArtifact(chosen.cwd, name))).arrayBuffer();
}

export function copyName({ name, version }: Chosen): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  const extension = kindOf(name).kind === "react" ? ".html" : name.slice(dot);
  return `${name.slice(0, dot)}${version ? ` (v${version.number})` : ""}${extension}`;
}

const send = <T>(command: string, chosen: Chosen, bytes: ArrayBuffer) =>
  invoke<T>(command, bytes, { headers: { name: encodeURIComponent(copyName(chosen)) } });

async function formulasIn(bytes: ArrayBuffer): Promise<number> {
  const table = openTable();
  try {
    const copy = bytes.slice(0);
    await table.ask("load", { bytes: copy, charset: findCharset(new Uint8Array(bytes)) }, [copy]);
    return await table.ask("formulas", {});
  } finally {
    table.close();
  }
}

/** Where it was saved, or null when the user changes their mind. */
export async function saveCopy(chosen: Chosen): Promise<string | null> {
  const bytes = await whole(chosen);
  if (kindOf(chosen.name).kind === "table") {
    const formulas = await formulasIn(bytes);
    const sure =
      !formulas ||
      (await askConfirm({
        title:
          formulas === 1 ? "A cell starts like a formula" : `${formulas.toLocaleString()} cells start like a formula`,
        body: "Excel can run cells like that when it opens the file. The copy stays as Claude wrote it, so look at them first if you don't expect any.",
        action: "Save it",
      }));
    if (!sure) return null;
  }
  return send<string | null>("save_artifact", chosen, bytes);
}

export async function openInBrowser(chosen: Chosen): Promise<void> {
  if (!outside.value().openedOutside) {
    const sure = await askConfirm({
      title: "Open it outside Tenhand?",
      body: "In your browser the page isn't closed off any more: its scripts can use the network and load things from other sites. You're only asked this once.",
      action: "Open in browser",
    });
    if (!sure) return;
    outside.update({ openedOutside: true });
  }
  await send("open_artifact", chosen, await whole(chosen));
}

const TEXT = new Set(["html", "react", "markdown", "diagram", "svg", "table", "text"]);
export const hasText = (name: string) => TEXT.has(kindOf(name).kind);
const PICTURE = new Set(["image", "svg", "diagram"]);
export const isPicture = (name: string) => PICTURE.has(kindOf(name).kind);

export async function copyText(chosen: Chosen): Promise<void> {
  const bytes = await read(chosen);
  const table = kindOf(chosen.name).kind === "table";
  await navigator.clipboard.writeText(
    new TextDecoder(table ? findCharset(new Uint8Array(bytes)) : "utf-8").decode(bytes),
  );
}

const SMALLEST_SVG = 1600;

async function png(bytes: ArrayBuffer, mime: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const [width, height] = [image.naturalWidth || 300, image.naturalHeight || 150];
    const scale = mime === "image/svg+xml" ? Math.max(1, SMALLEST_SVG / Math.max(width, height)) : 1;
    const canvas = Object.assign(document.createElement("canvas"), {
      width: Math.round(width * scale),
      height: Math.round(height * scale),
    });
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture is too large to copy.")))),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function copyAsPicture(chosen: Chosen): Promise<void> {
  const bytes = await read(chosen);
  const { kind, mime } = kindOf(chosen.name);
  if (kind === "diagram") return copyPicture(new TextDecoder().decode(bytes));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png(bytes, mime) })]);
}
