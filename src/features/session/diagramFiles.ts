import { invoke } from "@tauri-apps/api/core";
import { forDocuments, pngOf, svgFile } from "./diagrams";

const picture = async (source: string) => pngOf(await forDocuments(source));

export const copyPicture = (source: string) =>
  navigator.clipboard.write([new ClipboardItem({ "image/png": picture(source) })]);

export const savePng = async (source: string) =>
  invoke("save_picture", await (await picture(source)).arrayBuffer(), {
    headers: { name: "diagram", extension: "png" },
  });

export const saveSvg = async (source: string) =>
  invoke("save_text", { name: "diagram", extension: "svg", text: svgFile(await forDocuments(source)) });
