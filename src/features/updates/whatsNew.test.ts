import { describe, expect, it } from "vitest";
import packageJson from "../../../package.json";
import { releases, type Release } from "./releases";
import { newsTitle, parseSeen, splitReleases, updateNews } from "./whatsNew";

const release = (version: string, ...titles: string[]): Release => ({
  version,
  notes: titles.map((title) => ({ title, text: "" })),
});
const ALL = [release("0.10.0", "Themes"), release("0.9.0", "Extensions", "Cards"), release("0.1.0", "Sessions")];
const versions = (list: Release[]) => list.map(({ version }) => version);

describe("releases", () => {
  it("has notes for the version being built, newest first", () => {
    expect(releases[0].version).toBe(packageJson.version);
    expect(versions(splitReleases(releases, packageJson.version).shown)).toEqual([packageJson.version]);
  });

  it("only offers commands that exist", () => {
    const features = import.meta.glob<string>("../*/feature.{ts,tsx}", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const source = Object.values(features).join("\n");
    for (const { show } of releases.flatMap(({ notes }) => notes)) {
      if (show) expect(source).toContain(`id: "${show.command}"`);
    }
  });
});

describe("updateNews", () => {
  it("says nothing on a first install, the same version or an older one", () => {
    expect(updateNews(ALL, "0.10.0", null)).toBeNull();
    expect(updateNews(ALL, "0.10.0", "0.10.0")).toBeNull();
    expect(updateNews(ALL, "0.9.0", "0.10.0")).toBeNull();
  });

  it("names the first change and counts the rest, over skipped versions too", () => {
    expect(updateNews(ALL, "0.10.0", "0.9.0")).toEqual({ title: "Tenhand is now 0.10.0", body: "Themes." });
    expect(updateNews(ALL, "0.9.0", "0.1.0")?.body).toBe("Extensions and 1 other change.");
    expect(updateNews(ALL, "0.10.0", "0.1.0")?.body).toBe("Themes and 2 other changes.");
  });

  it("stays quiet about a version without notes", () => {
    expect(updateNews(ALL, "0.10.1", "0.10.0")).toBeNull();
  });
});

describe("splitReleases", () => {
  it("shows the version in use, with the older ones apart", () => {
    const { shown, earlier } = splitReleases(ALL, "0.9.0");
    expect([versions(shown), versions(earlier)]).toEqual([["0.9.0"], ["0.1.0"]]);
    expect(newsTitle(shown)).toBe("What’s new in Tenhand 0.9.0");
  });

  it("shows everything since the version you had", () => {
    const { shown, earlier } = splitReleases(ALL, "0.10.0", "0.1.0");
    expect([versions(shown), versions(earlier)]).toEqual([["0.10.0", "0.9.0"], ["0.1.0"]]);
    expect(newsTitle(shown, "0.1.0")).toBe("What’s new since 0.1.0");
  });

  it("names the version when only one is new", () => {
    expect(newsTitle(splitReleases(ALL, "0.10.0", "0.9.0").shown, "0.9.0")).toBe("What’s new in Tenhand 0.10.0");
  });
});

describe("parseSeen", () => {
  it("reads the last version, and forgives a damaged value", () => {
    expect(parseSeen('{"version":"0.1.0"}').version).toBe("0.1.0");
    for (const raw of [null, "nope", '{"version":1}']) expect(parseSeen(raw).version).toBeNull();
  });
});
