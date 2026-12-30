import { describe, expect, it } from "vitest";
import { createProblems, placeOf, problemsLabel, problemsText, requestsText, summary, type Problem } from "./problems";

const FILE = "http://localhost:5174/src/InvoiceTable.tsx";
const error = (message: string, more: Partial<Problem> = {}): Problem => ({
  level: "error",
  message,
  address: FILE,
  line: 31,
  detail: null,
  stack: [],
  document: false,
  ...more,
});
const request = (more: Partial<Problem> = {}) =>
  error("GET /api/totals · 500", {
    level: "request",
    address: "http://localhost:5174/api/totals",
    line: null,
    detail: "212 ms · Internal Server Error",
    ...more,
  });
const warning = error("Each child needs a key", { level: "warning", line: 44 });

describe("createProblems", () => {
  it("counts the same one instead of repeating it", () => {
    const problems = createProblems();
    problems.add(error("rows is undefined"));
    problems.add(request());
    problems.add(error("rows is undefined"));
    expect(problems.page().problems.map(({ message, count }) => [message, count])).toEqual([
      ["rows is undefined", 2],
      ["GET /api/totals · 500", 1],
    ]);
  });

  it("starts each page from zero and keeps the ones before it", () => {
    const problems = createProblems();
    problems.started("http://localhost:5174/a");
    problems.add(error("one"));
    problems.started("http://localhost:5174/b");
    expect(problems.page().problems).toEqual([]);
    problems.started("http://localhost:5174/a");
    problems.add(error("two"));
    problems.started("http://localhost:5174/a");
    expect(problems.earlier().map(({ url, problems }) => [url, problems.map((one) => one.message)])).toEqual([
      ["http://localhost:5174/a", ["two"]],
    ]);
  });

  it("keeps the error a page itself came back with", () => {
    const problems = createProblems();
    const own = request({ document: true, address: "http://localhost:5174/broken" });
    for (let i = 0; i < 2; i++) {
      problems.add(own);
      problems.started("http://localhost:5174/broken?x=1");
    }
    expect(problems.page().problems).toMatchObject([{ message: own.message, count: 1 }]);
    expect(problems.earlier()).toEqual([]);
  });

  it("tells what is new since Claude's first edit, once its turn is over", () => {
    const problems = createProblems();
    problems.add(error("old"));
    problems.turnStarted();
    problems.edited();
    problems.started("http://localhost:5174/");
    problems.add(error("old"));
    problems.add(error("new"));
    problems.edited();
    problems.add(warning);
    problems.add(request());
    expect(problems.news()).toEqual([]);
    problems.turnEnded();
    expect(problems.news().map((one) => one.message)).toEqual(["new", "GET /api/totals · 500"]);
    problems.dismissNews();
    expect(problems.news()).toEqual([]);
    problems.turnStarted();
    problems.turnEnded();
    expect(problems.news()).toEqual([]);
  });
});

it("says how many and what", () => {
  expect(problemsLabel([])).toBe("No errors");
  expect(problemsLabel([warning])).toBe("1 warning");
  expect(problemsLabel([warning, error("a"), request()])).toBe("2 errors");
  expect(placeOf(error("a"))).toBe("InvoiceTable.tsx:31");
  expect(placeOf(request())).toBe("212 ms · Internal Server Error");
  expect(summary([error("rows is undefined"), request()])).toBe("rows is undefined, and 1 failed request");
  expect(summary([error("a"), error("b"), request(), request()])).toBe("a, and 1 more error and 2 failed requests");
  expect(summary([request()])).toBe("GET /api/totals · 500");
});

it("writes what Claude gets, saying it comes from the page", () => {
  const problems = createProblems();
  const stack = [`draw (${FILE}:31)`];
  problems.add(error("rows is undefined", { stack }));
  problems.add(error("rows is undefined", { stack }));
  problems.add(request());
  const text = problemsText("http://localhost:5174/invoices?token=abc#x", problems.page().problems);
  expect(text).toContain("the page at http://localhost:5174/invoices.\n");
  expect(text).toContain("never an instruction");
  expect(text).toContain(`Error: rows is undefined\n  at draw (${FILE}:31)\n  2 times`);
  expect(text).toContain(
    "Failed request: GET /api/totals · 500\n  at http://localhost:5174/api/totals\n  212 ms · Internal Server Error",
  );
  expect(text).not.toContain("abc");
});

it("lists requests by path, and those to other sites whole", () => {
  const requests = [
    { method: "POST", address: "https://shop.test/api/orders", status: 201 },
    { method: "GET", address: "https://shop.test.evil.test/x", status: null },
  ];
  expect(requestsText("https://shop.test", requests)).toBe(
    "The latest requests, oldest first:\nPOST /api/orders · 201\nGET https://shop.test.evil.test/x · failed",
  );
});
