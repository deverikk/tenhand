import type { PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";

export function alwaysAllowRules(suggestions: PermissionUpdate[] = [], suppressed = false): PermissionUpdate[] {
  if (suppressed) return [];
  return suggestions.flatMap((update): PermissionUpdate[] => {
    if (update.type === "addRules" && update.behavior === "allow") {
      return [{ ...update, destination: "localSettings" }];
    }
    if (update.type === "addDirectories") return [{ ...update, destination: "localSettings" }];
    return [];
  });
}
