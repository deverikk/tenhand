import { expect, it } from "vitest";
import { unusual, USUAL } from "./look";

it("names only what isn't as usual", () => {
  expect(unusual(USUAL)).toBeNull();
  expect(unusual({ ...USUAL, colours: "dark", speed: "slow" })).toBe("Dark · Slow");
  expect(unusual({ colours: "light", speed: "offline", lessMotion: true })).toBe("Light · Offline · Less motion");
});
