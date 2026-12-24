import { describe, expect, it } from "vitest";
import { folderProblem, usedElsewhere } from "./extraFolders";

const HOME = "C:\\Users\\Sam";
const problem = (path: string, given: string[] = []) => folderProblem(path, "C:\\code\\app", given, HOME)?.title;

describe("folderProblem", () => {
  it("lets a session use a folder outside its own", () => {
    expect(problem("C:\\code\\shared")).toBeUndefined();
    expect(problem("C:\\Users\\Sam\\Documents")).toBeUndefined();
    expect(problem("\\\\server\\share\\folder")).toBeUndefined();
  });

  it("refuses whole drives and shares", () => {
    for (const path of ["C:\\", "D:", "\\\\server\\share"]) expect(problem(path)).toBe("That's a whole drive");
  });

  it("refuses the user folder and what holds it", () => {
    for (const path of [HOME, "c:/users/sam/", "C:\\Users"]) expect(problem(path)).toBe("That's everything you have");
  });

  it("says when the folder can be used already", () => {
    const already = "Claude can already use that folder";
    expect(problem("C:\\code\\app\\src")).toBe(already);
    expect(problem("C:\\code\\shared\\docs", ["C:\\code\\shared"])).toBe(already);
    expect(problem("C:\\code\\shared", ["C:\\code\\shared\\docs"])).toBeUndefined();
  });
});

it("notices another session that works in a folder now", () => {
  const sessions = [
    { id: "a", running: true, places: ["C:\\code\\app"] },
    { id: "b", running: true, places: [null, "c:/code/shared"] },
    { id: "c", running: false, places: ["C:\\code\\docs"] },
  ];
  expect(usedElsewhere("C:\\code\\shared", "a", sessions)).toBe(true);
  expect(usedElsewhere("C:\\code\\app", "a", sessions)).toBe(false);
  expect(usedElsewhere("C:\\code\\docs", "a", sessions)).toBe(false);
});
