import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

/**
 * Which cloud computer a bot's Team Computer runs on. Hidden while there is only the default;
 * saved the moment it changes, since the bot moves to another computer.
 */
export function CloudComputerPicker({
  bot,
  onChoose,
}: {
  bot: Bot;
  onChoose: (cloudComputerId: string | null) => Promise<void>;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const choices = useQuery({
    ...queries.computerProvider.cloud.choices.queryOptions(),
    refetchOnMount: "always",
  }).data;
  const [value, setValue] = useState(bot.cloudComputerId ?? "");
  useEffect(() => setValue(bot.cloudComputerId ?? ""), [bot.cloudComputerId]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const computers = choices?.computers ?? [];
  if (computers.length === 0) return null;
  const defaultName = choices?.defaultName;

  async function choose(next: string) {
    const previous = value;
    setValue(next);
    setPending(true);
    setError(null);
    try {
      await onChoose(next || null);
    } catch (caught) {
      setValue(previous);
      setError(errorText(caught, t`Could not change the computer`));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <label
        htmlFor={id}
        className="mt-3 flex min-h-11 items-center justify-between gap-3 text-body text-foreground"
      >
        <Trans>Runs on</Trans>
        <OptionSelect
          id={id}
          data-testid="bot-cloud-computer"
          className="max-w-2/3"
          // A choice that was deleted reads as the default.
          value={computers.some((computer) => computer.id === value) ? value : ""}
          disabled={pending}
          onValueChange={(next) => void choose(next)}
          options={[
            { value: "", label: defaultName ? t`Default (${defaultName})` : t`Default` },
            ...computers.map((computer) => ({
              value: computer.id,
              label: computer.name || t`Cloud computer`,
            })),
          ]}
        />
      </label>
      {error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
