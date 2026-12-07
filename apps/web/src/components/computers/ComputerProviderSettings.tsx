import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerProviderSettings as Settings } from "@rakazo/contracts";
import { Button, Field, FieldDescription, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { CircleHelp } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { SuccessPop } from "../ai/primitives";

type Draft = { provider: string; values: Record<string, string> };

// The RPC client hands out a new object on every property read, so pick by scope, never hold it.
function settingsApi(client: RpcClient, scope: "deployment" | "account") {
  return scope === "account" ? client.computerProvider.account : client.computerProvider;
}

// Field labels come from the server in English; translate the ones the registry uses.
export function useFieldLabel() {
  const { t } = useLingui();
  const labels: Record<string, string> = {
    accessKeyId: t`Access key ID`,
    accessKeySecret: t`Access key secret`,
    apiKey: t`API key`,
    apiToken: t`API token`,
    apiUrl: t`API URL`,
    baseUrl: t`API URL`,
    desktopId: t`Desktop ID`,
    endUserId: t`End user ID`,
    environmentId: t`Environment ID`,
    org: t`Organization`,
    region: t`Region`,
    regionId: t`Region`,
    rootfs: t`Root filesystem`,
    shape: t`Shape`,
    target: t`Target`,
    template: t`Template`,
  };
  // Wuying's own words, as its console and client use them.
  const providerLabels: Record<string, string> = {
    "wuying.desktopId": t`Wuying instance ID`,
    "wuying.endUserId": t`Convenience account ID`,
    "wuying.accessKeyId": t`Alibaba Cloud or RAM AccessKey ID`,
    "wuying.accessKeySecret": t`Alibaba Cloud or RAM AccessKey secret`,
  };
  return (field: { key: string; label: string }, provider?: string) =>
    providerLabels[`${provider}.${field.key}`] ?? labels[field.key] ?? field.label;
}

/** Where to find a setting's value, shown when the person asks for it. */
export function useFieldHelp() {
  const { t } = useLingui();
  const help: Record<string, string> = {
    "wuying.desktopId": t`The cloud computer's ID, starting with ecd-. It is in the cloud computer list of the Wuying console (ecd.console.aliyun.com).`,
    "wuying.endUserId": t`The convenience account the cloud computer is assigned to: the user name you sign in to the Wuying client with. The console shows it on the cloud computer. The live screen signs in as this account.`,
    "wuying.regionId": t`Where the cloud computer is, such as cn-hangzhou or cn-shanghai; the console shows it. Leave it empty for cn-hangzhou.`,
    "wuying.accessKeyId": t`An AccessKey that can start, stop and sign in to the cloud computer, and issue the token bots reach it with. Better than your main account's: a RAM user's, created in the RAM console (ram.console.aliyun.com) and allowed only ecd:DescribeDesktops, ecd:StartDesktops, ecd:StopDesktops, ecd:GetAuthCode, ecd:GetLatestThirdAppAccessToken and ecd:CreateThirdAppAccessToken.`,
    "wuying.accessKeySecret": t`Shown once, when the AccessKey is created. It is saved encrypted and never shown here again.`,
  };
  return (field: { key: string }, provider?: string) => help[`${provider}.${field.key}`];
}

function draftFrom(settings: Settings): Draft {
  return { provider: settings.provider, values: settings.values };
}

export function ComputerProviderSettings({
  scope,
  onProviderChange,
}: {
  scope: "deployment" | "account";
  onProviderChange?: (sandboxProvider: string) => void;
}) {
  const { t } = useLingui();
  const fieldLabel = useFieldLabel();
  const fieldHelp = useFieldHelp();
  const selectId = useId();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const queries = useSpaceQueries();
  const save = useSave({
    save: (next: Draft, client) => settingsApi(client, scope).update(next),
    // The deployment's provider is part of the account read.
    stale: scope === "deployment" ? [queries.me.key()] : [],
    onSaved: (next) => {
      setSettings(next);
      setDraft(draftFrom(next));
      setSaved(true);
      // An account's choice covers only its Team Computers, never what the deployment runs.
      if (scope === "deployment")
        onProviderChange?.(next.provider === "default" ? next.defaultProvider : next.provider);
    },
  });
  const signIn = useSave({
    save: (provider: string, client) => client.computerProvider.account.signIn.begin({ provider }),
    // The provider sends the browser back to the callback page, which finishes the connection.
    onSaved: ({ url }) => window.location.assign(url),
    closesScreen: true,
  });
  const pending = save.pending || signIn.pending;

  useEffect(() => {
    let alive = true;
    settingsApi(rpc, scope)
      .get()
      .then((next) => {
        if (!alive) return;
        setSettings(next);
        setDraft(draftFrom(next));
      })
      .catch((caught: unknown) => {
        if (alive) setLoadError(errorText(caught, t`Could not load computer settings`));
      });
    return () => {
      alive = false;
    };
  }, [scope, t]);

  if (!draft || !settings) {
    return loadError ? (
      <p role="alert" className="mt-3 text-body-sm text-destructive">
        {loadError}
      </p>
    ) : null;
  }

  const set = (patch: Partial<Draft>) => {
    setSaved(false);
    setDraft({ ...draft, ...patch });
  };
  const descriptor = settings.providers.find((provider) => provider.id === draft.provider);
  if (settings.providers.length === 0) return null;
  // A provider the account signs in to takes no keys here; signing in saves it.
  const signsIn = scope === "account" && descriptor?.capabilities.signIn;
  const signedIn = draft.provider === settings.provider ? settings.signedIn : null;
  return (
    <>
      <form
        className="mt-4 grid gap-3"
        data-testid="computer-provider-settings"
        onSubmit={(event) => {
          event.preventDefault();
          save.run(draft);
        }}
      >
        {/* Edits made while a save is in flight would be replaced by what it saved. */}
        <fieldset className="contents" disabled={pending}>
          <Field>
            <FieldLabel htmlFor={selectId}>
              <Trans>New computers run on</Trans>
            </FieldLabel>
            <OptionSelect
              id={selectId}
              value={draft.provider}
              onValueChange={(provider) =>
                set({
                  provider,
                  values: provider === settings.provider ? settings.values : {},
                })
              }
              options={[
                { value: "default", label: t`Default` },
                ...settings.providers.map((provider) => ({
                  value: provider.id,
                  label: provider.displayName,
                })),
              ]}
            />
          </Field>
          {signsIn
            ? null
            : descriptor?.fields.map((field) => {
                const saved =
                  draft.provider === settings.provider &&
                  settings.savedSecrets[field.key] &&
                  !descriptor.fields.some(
                    (candidate) =>
                      candidate.kind === "url" &&
                      draft.values[candidate.key] !== settings.values[candidate.key],
                  );
                const change = (value: string) =>
                  set({ values: { ...draft.values, [field.key]: value } });
                return field.kind === "select" ? (
                  <Field key={field.key}>
                    <FieldLabel htmlFor={`${selectId}-${field.key}`}>
                      {fieldLabel(field, draft.provider)}
                    </FieldLabel>
                    <OptionSelect
                      id={`${selectId}-${field.key}`}
                      value={draft.values[field.key] || (field.required ? null : "")}
                      onValueChange={change}
                      required={field.required}
                      className="w-fit"
                      options={[
                        ...(field.required ? [] : [{ value: "", label: t`Default` }]),
                        ...(field.options ?? []),
                      ]}
                    />
                  </Field>
                ) : (
                  <TextField
                    key={field.key}
                    label={fieldLabel(field, draft.provider)}
                    help={fieldHelp(field, draft.provider)}
                    value={draft.values[field.key] ?? ""}
                    onChange={change}
                    required={field.required && !saved}
                    secret={field.kind === "secret"}
                    type={field.kind === "url" ? "url" : "text"}
                    placeholder={saved ? t`Saved` : undefined}
                  />
                );
              })}
        </fieldset>
        {save.error ? (
          <p role="alert" className="text-body-sm text-destructive">
            {errorText(save.error, t`Could not save computer settings`)}
          </p>
        ) : null}
        {signIn.error ? (
          <p role="alert" className="text-body-sm text-destructive">
            {errorText(signIn.error, t`Could not start signing in`)}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          {signsIn && descriptor ? (
            signedIn === "active" ? null : (
              <Button
                type="button"
                size="sm"
                disabled={pending}
                onClick={() => signIn.run(descriptor.id)}
              >
                {signedIn === "expired" ? (
                  <Trans>Sign in to {descriptor.displayName} again</Trans>
                ) : (
                  <Trans>Sign in to {descriptor.displayName}</Trans>
                )}
              </Button>
            )
          ) : (
            <Button type="submit" size="sm" disabled={pending}>
              <Trans>Save</Trans>
            </Button>
          )}
          {saved ? <SuccessPop label={t`Saved`} /> : null}
        </div>
      </form>
    </>
  );
}

export function TextField({
  label,
  help,
  value,
  onChange,
  placeholder,
  required,
  secret,
  type = "text",
}: {
  label: string;
  /** Where to find the value; folded away until asked for. */
  help?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  secret?: boolean;
  type?: "text" | "url";
}) {
  const { t } = useLingui();
  const id = useId();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <Field>
      <div className="flex items-center gap-1">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {help ? (
          <button
            type="button"
            aria-label={t`About ${label}`}
            aria-expanded={helpOpen}
            aria-controls={helpId}
            onClick={() => setHelpOpen(!helpOpen)}
            className="-my-1 inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:text-foreground"
          >
            <CircleHelp aria-hidden="true" size={14} />
          </button>
        ) : null}
      </div>
      <Input
        id={id}
        type={secret ? "password" : type}
        autoComplete={secret ? "off" : undefined}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        required={required}
        aria-describedby={help && helpOpen ? helpId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {help ? (
        <FieldDescription id={helpId} hidden={!helpOpen} className="text-body-sm">
          {help}
        </FieldDescription>
      ) : null}
    </Field>
  );
}
