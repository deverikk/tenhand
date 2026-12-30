import { describe, expect, it } from "vitest";
import type { ReviewComment } from "./comments";
import { commentFile, commentsIn, repositoryOf } from "./repositories";

const comment = (id: number, file: string) => ({ id, file }) as ReviewComment;

describe("changes in more than one project", () => {
  it("keeps the comments of each project apart", () => {
    const root = "C:/code/shared-ui";
    const all = [comment(1, "src/a.ts"), comment(2, commentFile(root, "src/a.ts"))];
    expect(all[1].file).toBe("C:/code/shared-ui/src/a.ts");
    expect(commentsIn(all, null)).toEqual([comment(1, "src/a.ts")]);
    expect(commentsIn(all, root)).toEqual([comment(2, "src/a.ts")]);
    expect(commentsIn(all, "C:/code/shared")).toEqual([]);
  });

  it("finds the project a file is in", () => {
    const others = [{ path: "C:\\code\\shared-ui", root: "C:/code/shared-ui", files: 1 }];
    expect(repositoryOf("c:\\code\\shared-ui\\src\\a.ts", others)).toBe("C:/code/shared-ui");
    expect(repositoryOf("src/a.ts", others)).toBeNull();
  });
});
