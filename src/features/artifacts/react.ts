export interface Trouble {
  message: string;
  line: number | null;
  /** The package it needs that isn't built in. */
  missing: string | null;
  /** Whether an earlier version is still on screen. */
  showing: boolean;
}

export type Compiled = { code: string } | { message: string; line: number | null };

/** Turns a component into plain JavaScript, line for line, so an error keeps its place. */
export async function compile(name: string, source: string): Promise<Compiled> {
  const { transform } = await import("sucrase");
  try {
    const { code } = transform(source, {
      transforms: name.toLowerCase().endsWith(".tsx") ? ["typescript", "jsx", "imports"] : ["jsx", "imports"],
      jsxRuntime: "automatic",
      production: true,
    });
    return { code };
  } catch (error) {
    const [, message, line] = /^(.*?)(?: \((\d+):\d+\))?$/s.exec(
      error instanceof Error ? error.message : String(error),
    )!;
    return { message, line: line ? Number(line) : null };
  }
}

type Part = "react" | "recharts" | "lucide";
const PARTS: Record<Part, () => Promise<{ default: string }>> = {
  react: () => import("virtual:artifact-runtime/react"),
  recharts: () => import("virtual:artifact-runtime/recharts"),
  lucide: () => import("virtual:artifact-runtime/lucide"),
};
const PART_OF: Record<string, Part> = { recharts: "recharts", "lucide-react": "lucide" };
const BUILT_IN = new Set(["react", "react/jsx-runtime", "react-dom", "react-dom/client", ...Object.keys(PART_OF)]);

const required = (code: string) => [...code.matchAll(/\brequire\((['"])(.+?)\1\)/g)].map((one) => one[2]);

export const partsFor = (code: string): Part[] => [
  "react",
  ...new Set(required(code).flatMap((name) => PART_OF[name] ?? [])),
];
export const missingIn = (code: string) => required(code).find((name) => !BUILT_IN.has(name)) ?? null;
export const loadPart = async (part: Part) => (await PARTS[part]()).default;

const literal = (text: string) =>
  JSON.stringify(text).replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);

/** The scripts that run a compiled component. Its own lines start on the first one. */
export const runScripts = (id: number, name: string, code: string) => [
  `expectArtifact(${id},${literal(name)})`,
  `showArtifact(${id},${literal(name)},function(require,module,exports){${code}\n});\n//# sourceURL=${encodeURIComponent(name)}`,
];

const inPage = (script: string) => script.replace(/<(?=\/script|!--|script)/gi, "\\x3C");
const inText = (text: string) => text.replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;"));

/** A component with everything it needs as one page that works anywhere. */
export async function pageOf(name: string, source: string): Promise<string> {
  const compiled = await compile(name, source);
  if (!("code" in compiled))
    throw new Error(compiled.line ? `Line ${compiled.line}: ${compiled.message}` : compiled.message);
  const missing = missingIn(compiled.code);
  if (missing) throw new Error(`It needs “${missing}”, which isn't built in.`);
  const parts = await Promise.all(partsFor(compiled.code).map(loadPart));
  const scripts = [...parts, ...runScripts(1, name, compiled.code)];
  return `<!doctype html>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width" />
<title>${inText(name.replace(/\.[jt]sx$/i, ""))}</title>
<style>body { margin: 0; font: 14px/1.5 "Segoe UI", system-ui, sans-serif; }</style>
<body>
${scripts.map((script) => `<script>${inPage(script)}</script>`).join("\n")}
</body>
`;
}

const LONGEST = 500;

/** What a frame says is never trusted: it comes from the page Claude wrote. */
export function readTrouble(data: Record<string, unknown>): Trouble {
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, LONGEST) : "");
  return {
    message: text(data.message) || "It stopped without saying why",
    line: Number.isInteger(data.line) && (data.line as number) > 0 ? (data.line as number) : null,
    missing: text(data.missing) || null,
    showing: data.showing === true,
  };
}

export function askAbout(name: string, trouble: Trouble): string {
  const file = `.artifacts/${name}`;
  if (trouble.missing)
    return `${file} needs "${trouble.missing}", which isn't built in. Only react, react-dom, recharts and lucide-react are. Please do it another way.`;
  return `${file} doesn't work. ${trouble.line ? `Line ${trouble.line}: ` : ""}${trouble.message}\nPlease fix it.`;
}
