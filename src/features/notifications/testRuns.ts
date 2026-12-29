const TESTS =
  /^(?:\w+=\S+\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|(?:(?:npx|pnpm|yarn|bunx)\s+)?(?:vitest|jest|playwright\s+test|mocha)\b|(?:python\d?\s+-m\s+|uv\s+run\s+)?pytest\b|(?:cargo|go|dotnet|deno|mix|swift|flutter|php artisan)\s+test\b|(?:\.\/)?(?:gradlew?|mvnw?)\s+(?:\S+\s+)*test\b|(?:bundle\s+exec\s+)?rspec\b)/;

/** Only a command whose exit code says how the tests went: a pipe or a second command hides it. */
export function runsTests(command: string) {
  if (/[|;\n]|(?<!&)&(?!&)/.test(command.replace(/\d?>&\d/g, ""))) return false;
  return command.split("&&").some((part) => TESTS.test(part.trim()));
}
