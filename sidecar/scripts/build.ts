import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const tauriTarget = "x86_64-pc-windows-msvc";
const outfile = join(import.meta.dirname, "..", "..", "src-tauri", "binaries", `navarch-sidecar-${tauriTarget}.exe`);

mkdirSync(dirname(outfile), { recursive: true });

const build = spawnSync(
  "bun",
  ["build", "src/main.ts", "--compile", "--minify", "--target=bun-windows-x64", "--outfile", outfile],
  { cwd: join(import.meta.dirname, ".."), stdio: "inherit" },
);
if (build.error) throw build.error;
process.exitCode = build.status ?? 1;
