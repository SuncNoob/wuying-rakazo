import { describe, expect, it } from "vitest";
import { computerProviderDescriptors } from "../computers/computer-provider-registry.js";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import {
  deploymentDisabledBuiltinTools,
  deploymentHiddenFeatures,
  hiddenComputerProviderIds,
} from "./deployment-trim.js";

const run = {
  graphicalToolsAllowed: true,
  groupId: null,
  trigger: "user",
  semanticMemoryEnabled: false,
  messagingChannelRun: false,
} as const;

describe("what a deployment switches off", () => {
  it("hides and disables nothing when the settings are unset or blank", () => {
    expect(deploymentHiddenFeatures({})).toEqual([]);
    expect(deploymentDisabledBuiltinTools({ RAKAZO_DISABLED_BUILTIN_TOOLS: " " })).toEqual([]);
    expect(hiddenComputerProviderIds({}).size).toBe(0);
  });

  it("reads names separated by commas or spaces", () => {
    const env = { RAKAZO_HIDDEN_FEATURES: "organizations, docs computer-provider:fake" };
    expect(deploymentHiddenFeatures(env)).toEqual([
      "organizations",
      "docs",
      "computer-provider:fake",
    ]);
    expect([...hiddenComputerProviderIds(env)]).toEqual(["fake"]);
  });

  it("leaves a hidden computer provider out of what Settings offers", () => {
    const all = computerProviderDescriptors(true).map((provider) => provider.id);
    const [first] = all;
    expect(first).toBeDefined();
    process.env.RAKAZO_HIDDEN_FEATURES = `computer-provider:${first}`;
    try {
      expect(computerProviderDescriptors(true).map((provider) => provider.id)).toEqual(
        all.filter((id) => id !== first),
      );
    } finally {
      delete process.env.RAKAZO_HIDDEN_FEATURES;
    }
  });

  it("offers no bot a built-in tool the deployment disabled", () => {
    const offered = (tools: { name: string }[]) => tools.map((tool) => tool.name);
    expect(offered(selectBuiltinToolsForRun(run))).toContain("list_calendars");
    process.env.RAKAZO_DISABLED_BUILTIN_TOOLS = "list_calendars,create_reminder";
    try {
      const names = offered(selectBuiltinToolsForRun(run));
      expect(names).not.toContain("list_calendars");
      expect(names).not.toContain("create_reminder");
      expect(names).toContain("shell");
    } finally {
      delete process.env.RAKAZO_DISABLED_BUILTIN_TOOLS;
    }
  });
});
