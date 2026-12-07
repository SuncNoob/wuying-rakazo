import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import { SwitchRow } from "../bots/bot-settings-sections";

/**
 * Whether a bot's computer powers off after a while idle. Saved the moment it changes; the
 * switch shows what was saved until the computer's status says so itself.
 */
export function ComputerIdleSleep({ botId, enabled }: { botId: string; enabled: boolean }) {
  const { t } = useLingui();
  const id = useId();
  const [saved, setSaved] = useState<boolean | null>(null);
  const save = useSave({
    save: (next: boolean, rpc) => rpc.computer.setIdleSleep({ botId, enabled: next }),
    onSaved: (_saved, next) => setSaved(next),
  });
  // A status that changed since the save replaces what the save left here.
  const [seen, setSeen] = useState(enabled);
  if (seen !== enabled) {
    setSeen(enabled);
    setSaved(null);
  }
  const shown = saved ?? enabled;
  return (
    <>
      <SwitchRow
        id={id}
        label={<Trans>Power off when idle</Trans>}
        checked={save.pending && save.input !== undefined ? save.input : shown}
        disabled={save.pending}
        onChange={(next) => save.run(next)}
      />
      {save.error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(save.error, t`Could not save computer settings`)}
        </p>
      ) : null}
    </>
  );
}
