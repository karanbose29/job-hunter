"use client";
import { useState } from "react";
import { useFormStatus } from "react-dom";
import { PROVIDERS, PROVIDER_INFO, type Provider } from "@/lib/ai/providers";
import { saveAiKeyAction } from "@/app/account/ai-actions";

function SaveButton() {
  const { pending } = useFormStatus();
  return <button className="btn btn-primary" disabled={pending}>{pending ? "Checking the key…" : "Check and connect"}</button>;
}

/** Add or replace the candidate's own key for one provider. The key is checked before it is saved. */
export function AiKeyForm({ connected }: { connected: Provider[] }) {
  const [provider, setProvider] = useState<Provider>("gemini");
  const info = PROVIDER_INFO[provider];
  const replacing = connected.includes(provider);
  return (
    <form action={saveAiKeyAction} className="space-y-3" autoComplete="off">
      <div>
        <label htmlFor="ai-provider" className="label">Provider</label>
        <select id="ai-provider" name="provider" className="select" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
          {PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_INFO[p].label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="ai-model" className="label">Model</label>
        {info.anyModel ? (
          <>
            <input id="ai-model" name="model" className="input" defaultValue={info.defaultModel} key={provider} spellCheck={false} />
            <p className="hint">Any model id OpenRouter lists, such as {info.defaultModel}. The check confirms it exists.</p>
          </>
        ) : (
          <select id="ai-model" name="model" className="select" defaultValue={info.defaultModel} key={provider}>
            {info.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        )}
      </div>
      <div>
        <label htmlFor="ai-key" className="label">API key</label>
        <input id="ai-key" name="api_key" type="password" className="input" required minLength={8} maxLength={500}
          autoComplete="off" spellCheck={false} placeholder={replacing ? "Paste a new key to replace the saved one" : "Paste your key"} />
        <p className="hint">
          Get a key from <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">{info.keyUrl.replace(/^https:\/\//, "")}</a>
          {provider === "gemini" ? ". A free Gemini key takes about 30 seconds." : "."}
        </p>
        {info.note && <p className="hint">{info.note}</p>}
      </div>
      <SaveButton />
    </form>
  );
}
