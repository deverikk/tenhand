import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const PREFIX = "virtual:artifact-runtime/";
const SHARED = ["react", "react-dom", "react/jsx-runtime"];

/** Every part uses the React of the first one. As CommonJS, since some packages still `require` it. */
const sharedReact: Plugin = {
  name: "artifact-shared-react",
  enforce: "pre",
  resolveId: (id) => (SHARED.includes(id) ? `\0shared:${id}.cjs` : undefined),
  load(id) {
    const name = /^\0shared:(.+)\.cjs$/.exec(id)?.[1];
    return name && `module.exports = globalThis.artifactModules[${JSON.stringify(name)}];`;
  },
};

async function bundle(part: string): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: "error",
    plugins: part === "react" ? [] : [sharedReact],
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL(`../src/features/artifacts/frame/${part}.js`, import.meta.url)),
        formats: ["iife"],
        name: "artifactPart",
      },
    },
  });
  const [{ output }] = [built].flat() as { output: { code: string }[] }[];
  return output[0].code;
}

/** What a React artifact can import, each part as the text of one script to hand to its frame. */
export function artifactRuntime(): Plugin {
  const done = new Map<string, Promise<string>>();
  return {
    name: "artifact-runtime",
    resolveId: (id) => (id.startsWith(PREFIX) ? `\0${id}` : undefined),
    async load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return;
      const part = id.slice(PREFIX.length + 1);
      if (!done.has(part)) done.set(part, bundle(part));
      return `export default ${JSON.stringify(await done.get(part))}`;
    },
  };
}
