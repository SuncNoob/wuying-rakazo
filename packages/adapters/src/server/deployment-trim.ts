/**
 * What an operator switches off on one deployment, read from the environment the API and worker
 * share. Nothing is removed from the code: unset or blank shows and offers everything.
 */

function names(value: string | undefined): string[] {
  return (value ?? "").split(/[\s,]+/).filter(Boolean);
}

/**
 * Entries hidden from the apps (RAKAZO_HIDDEN_FEATURES): "organizations", "docs",
 * "computer-provider:<id>" for a computer provider Settings should not offer, or
 * "cloud-computer-choice" where every bot stays on its default computer.
 */
export function deploymentHiddenFeatures(env: NodeJS.ProcessEnv = process.env): string[] {
  return names(env.RAKAZO_HIDDEN_FEATURES);
}

/** Whether a bot is offered other cloud computers than its default here. */
export function cloudComputerChoiceHidden(env: NodeJS.ProcessEnv = process.env): boolean {
  return deploymentHiddenFeatures(env).includes("cloud-computer-choice");
}

const COMPUTER_PROVIDER_PREFIX = "computer-provider:";

/** Computer provider ids Settings does not offer here. One already in use keeps working. */
export function hiddenComputerProviderIds(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    deploymentHiddenFeatures(env)
      .filter((entry) => entry.startsWith(COMPUTER_PROVIDER_PREFIX))
      .map((entry) => entry.slice(COMPUTER_PROVIDER_PREFIX.length)),
  );
}

/**
 * Built-in tools no bot is offered here (RAKAZO_DISABLED_BUILTIN_TOOLS), by the same names a bot's
 * own settings switch off: tools whose feature cannot work on this deployment.
 */
export function deploymentDisabledBuiltinTools(env: NodeJS.ProcessEnv = process.env): string[] {
  return names(env.RAKAZO_DISABLED_BUILTIN_TOOLS);
}
