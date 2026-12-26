import { CoreError, isLocalUrl, type LlmCheck } from "@erase/core";
import { KeyRound, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button, Input, Select, toast } from "../../components/index.ts";
import { usePlatform } from "../../platform/context.tsx";
import { AiError } from "./AiError.tsx";
import { CUSTOM_PRESET, effectiveModel, presetByName, servicePresets, type AiChoice } from "./config.ts";
import { testConnection } from "./detect.ts";
import { keyHint, looksLikeKey, removeKey, saveKey } from "./keys.ts";
import { loadAiPrefs, parsePrice, setPrices } from "./prefs.ts";
import { strings } from "./strings.ts";

export interface ServiceSetupProps {
  /** Starting choice (settings opens with the saved one). */
  initial?: AiChoice | null;
  /** Called after the key (if any) is saved and the choice is valid. */
  onSaved(choice: AiChoice): void;
  /** Label of the main button. */
  saveLabel?: string;
  /** Show the "Remove key" button and keep the form open after saving (settings). */
  inSettings?: boolean;
  onBack?: () => void;
}

/** Pick a service, paste a key (kept in the keychain only), choose a model, test the connection. */
export function ServiceSetup({ initial, onSaved, saveLabel, inSettings, onBack }: ServiceSetupProps) {
  const platform = usePlatform();
  const t = strings.service;
  const ids = { key: useId(), model: useId(), url: useId(), pin: useId(), pout: useId() };
  const presets = servicePresets();
  const startPreset = initial && presets.some((p) => p.name === initial.preset) ? initial.preset : presets[0]!.name;
  const [preset, setPreset] = useState(startPreset);
  const [model, setModel] = useState(initial && initial.preset === startPreset ? initial.model : "");
  const [baseUrl, setBaseUrl] = useState(initial && initial.preset === startPreset ? initial.baseUrl : "");
  const [key, setKey] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [check, setCheck] = useState<LlmCheck | null>(null);
  const [testing, setTesting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const def = presetByName(preset)!;
  const choice: AiChoice = { preset, baseUrl: def.name === CUSTOM_PRESET ? baseUrl.trim() : "", model: model.trim() };
  const customUrl = choice.baseUrl;
  const needsKey = def.needs_key || (preset === CUSTOM_PRESET && choice.baseUrl !== "" && !isLocalUrl(choice.baseUrl));

  useEffect(() => {
    let live = true;
    setCheck(null);
    setProblem(null);
    void (async () => {
      const [h, prefs] = await Promise.all([
        needsKey ? keyHint(platform, { preset, baseUrl: customUrl, model: "" }) : Promise.resolve(null),
        loadAiPrefs(platform.files),
      ]);
      if (!live) return;
      setHint(h);
      const p = prefs.prices[preset];
      setPriceIn(p?.input_usd_per_mtok != null ? String(p.input_usd_per_mtok) : "");
      setPriceOut(p?.output_usd_per_mtok != null ? String(p.output_usd_per_mtok) : "");
    })();
    return () => {
      live = false;
    };
  }, [platform, preset, needsKey, customUrl]);

  const persist = async (): Promise<boolean> => {
    setProblem(null);
    if (needsKey && key.trim() !== "") {
      if (!looksLikeKey(key)) {
        setProblem(t.keyBad);
        return false;
      }
      await saveKey(platform, choice, key);
      setKey("");
      setHint(await keyHint(platform, choice));
    }
    if (effectiveModel(choice) === "") {
      setProblem(t.modelRequired);
      return false;
    }
    await setPrices(platform.files, preset, { input_usd_per_mtok: parsePrice(priceIn), output_usd_per_mtok: parsePrice(priceOut) });
    return true;
  };

  const test = async (): Promise<void> => {
    setTesting(true);
    setCheck(null);
    try {
      if (!(await persist())) return;
      setCheck(await testConnection(platform, choice));
    } catch (e) {
      setCheck({ status: "unavailable", error: e instanceof CoreError ? e.code : "llm_request_failed", models: [] });
    } finally {
      setTesting(false);
    }
  };

  const save = async (): Promise<void> => {
    if (await persist()) onSaved(choice);
  };

  const remove = async (): Promise<void> => {
    await removeKey(platform, choice);
    setHint(null);
    setCheck(null);
    toast(t.keyRemoved);
  };

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {t.providerLabel}
        <Select
          ariaLabel={t.providerLabel}
          value={preset}
          onValueChange={(v) => {
            setPreset(v);
            setModel("");
            setBaseUrl("");
          }}
          options={presets.map((p) => ({ value: p.name, label: p.name }))}
          className="w-full max-w-xs font-normal"
        />
      </label>

      {preset === CUSTOM_PRESET && (
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.url} className="text-sm font-semibold">
            {t.urlLabel}
          </label>
          <Input id={ids.url} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={t.urlPlaceholder} spellCheck={false} autoComplete="off" />
          <p className="text-xs text-fg-muted">{t.urlHelp}</p>
        </div>
      )}

      {needsKey && (
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.key} className="text-sm font-semibold">
            {t.keyLabel}
          </label>
          {hint !== null && key === "" ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm" data-testid="key-saved">
              <KeyRound className="size-4 text-keep" aria-hidden />
              <span>{t.keySaved(hint)}</span>
              <Button variant="link" size="sm" onClick={() => setHint(null)}>
                {t.keyReplace}
              </Button>
              {inSettings && (
                <Button variant="ghost" size="sm" onClick={() => void remove()}>
                  <Trash2 /> {t.keyRemove}
                </Button>
              )}
            </div>
          ) : (
            <Input
              id={ids.key}
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={t.keyPlaceholder}
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <p className="text-xs text-fg-muted">{platform.appInfo.os === "web" ? t.keyHelpWeb : t.keyHelp}</p>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={ids.model} className="text-sm font-semibold">
          {t.modelLabel}
        </label>
        <Input id={ids.model} value={model} onChange={(e) => setModel(e.target.value)} placeholder={def.model || "model-name"} spellCheck={false} autoComplete="off" dir="ltr" />
        <p className="text-xs text-fg-muted">{def.model !== "" ? t.modelHelp : t.modelRequired}</p>
      </div>

      <details className="rounded-xl border border-line px-4 py-2 text-sm">
        <summary className="cursor-pointer font-semibold">{t.pricesTitle}</summary>
        <p className="mt-2 text-xs text-fg-muted">{t.pricesHelp}</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.pin} className="text-xs font-semibold">
              {t.priceInput}
            </label>
            <Input id={ids.pin} inputMode="decimal" value={priceIn} onChange={(e) => setPriceIn(e.target.value)} placeholder="0.00" />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.pout} className="text-xs font-semibold">
              {t.priceOutput}
            </label>
            <Input id={ids.pout} inputMode="decimal" value={priceOut} onChange={(e) => setPriceOut(e.target.value)} placeholder="0.00" />
          </div>
        </div>
      </details>

      {problem !== null && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {check?.status === "ok" && (
        <p role="status" className="text-sm font-semibold text-keep">
          {t.testOk}
        </p>
      )}
      {check?.status === "unavailable" && (
        <div>
          <AiError error={new CoreError(check.error ?? "llm_unavailable", "")} onRetry={() => void test()} inSettings />
          {check.models.length > 0 && <p className="mt-2 text-xs text-fg-muted">{t.modelsFound(check.models)}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {onBack && (
          <Button variant="ghost" onClick={onBack}>
            {strings.card.back}
          </Button>
        )}
        <Button variant="secondary" disabled={testing} onClick={() => void test()}>
          {testing ? t.testing : t.test}
        </Button>
        <Button onClick={() => void save()}>{saveLabel ?? t.save}</Button>
      </div>
    </div>
  );
}
