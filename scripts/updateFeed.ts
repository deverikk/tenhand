import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const decode = (text: string) => Buffer.from(text, "base64");

/** Minisign puts the key's id after a two-byte algorithm, in keys and signatures alike. */
const keyId = (file: string) =>
  decode(decode(file).toString().split("\n")[1] ?? "")
    .subarray(2, 10)
    .toString("hex");

export function updateFeed(release: { version: string; url: string; signature: string; pubkey: string }) {
  const signature = release.signature.trim();
  if (!keyId(signature) || keyId(signature) !== keyId(release.pubkey)) {
    throw new Error("The installer is signed with another key than the one in tauri.conf.json");
  }
  return {
    version: release.version,
    platforms: { "windows-x86_64": { url: release.url, signature } },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [folder, repository] = process.argv.slice(2);
  if (!folder || !repository) throw new Error("Usage: node scripts/updateFeed.ts <installer folder> <owner/repo>");
  const json = (path: string) => JSON.parse(readFileSync(join(import.meta.dirname, "..", path), "utf8"));
  const { version } = json("package.json");
  const installer = `Tenhand_${version}_x64-setup.exe`;
  const feed = updateFeed({
    version,
    url: `https://github.com/${repository}/releases/download/v${version}/${installer}`,
    signature: readFileSync(join(folder, `${installer}.sig`), "utf8"),
    pubkey: json("src-tauri/tauri.conf.json").plugins.updater.pubkey,
  });
  writeFileSync(join(folder, "latest.json"), JSON.stringify(feed, null, 2));
}
