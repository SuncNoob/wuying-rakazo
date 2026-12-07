import {
  beginAccountComputerSignIn,
  completeAccountComputerSignIn,
  getAccountComputerSettings,
  getComputerProviderSettings,
  listAccountCloudComputers,
  listCloudComputerChoices,
  removeCloudComputer,
  saveCloudComputer,
  updateAccountComputerSettings,
  updateComputerProviderSettings,
} from "../computers/computer-provider-config.js";
import { moveAccountComputers } from "./computer.js";
import type { RouterContext } from "./context.js";

export function computerProviderRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  return {
    computerProvider: {
      get: authed.computerProvider.get.handler(({ context }) =>
        getComputerProviderSettings(deps, context.actor),
      ),
      update: authed.computerProvider.update.handler(({ context, input }) =>
        updateComputerProviderSettings(deps, context.actor, input),
      ),
      account: {
        get: authed.computerProvider.account.get.handler(({ context }) =>
          getAccountComputerSettings(deps, context.actor),
        ),
        update: authed.computerProvider.account.update.handler(async ({ context, input }) => {
          const settings = await updateAccountComputerSettings(deps, context.actor, input);
          await moveAccountComputers(ctx, context.actor);
          return settings;
        }),
        signIn: {
          begin: authed.computerProvider.account.signIn.begin.handler(({ context, input }) =>
            beginAccountComputerSignIn(deps, context.actor, input.provider),
          ),
          complete: authed.computerProvider.account.signIn.complete.handler(({ context, input }) =>
            completeAccountComputerSignIn(deps, context.actor, input),
          ),
        },
      },
      cloud: {
        list: authed.computerProvider.cloud.list.handler(({ context }) =>
          listAccountCloudComputers(deps, context.actor),
        ),
        choices: authed.computerProvider.cloud.choices.handler(({ context }) =>
          listCloudComputerChoices(deps, context.actor),
        ),
        save: authed.computerProvider.cloud.save.handler(async ({ context, input }) => {
          const saved = await saveCloudComputer(deps, context.actor, input);
          await moveAccountComputers(ctx, context.actor);
          return saved;
        }),
        remove: authed.computerProvider.cloud.remove.handler(({ context, input }) =>
          removeCloudComputer(deps, context.actor, input.id),
        ),
      },
    },
  };
}
