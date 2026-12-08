"use client";

import { useActionState, useState } from "react";
import { PlatformLogo } from "@/components/platform-logo";
import { PendingButton } from "@/components/pending-button";
import { createTeardownAction, type TeardownFormState } from "./actions";

const fieldClass =
  "w-full rounded-[7px] border border-line bg-surface px-3.5 text-[14px] text-ink outline-none placeholder:text-muted focus:border-ink";
const chipClass =
  "inline-flex h-10 cursor-pointer select-none items-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[12px] font-medium text-ink transition-colors hover:border-ink has-checked:border-ink has-checked:bg-ink has-checked:text-paper";

/** A fictional competitor ad, so the screen can be tried without hunting for one. */
const EXAMPLE = {
  competitor: "Brightmoor Skin",
  platform: "meta",
  adText:
    "Still waking up with tight, flaky skin? 🌙\n\nOur Overnight Recovery Balm is the #1 night cream for dry skin. Dermatologist-developed. Loved by 100,000+ customers.\n\nGet 25% off your first order this week only.\n\nShop now →",
};

export function TeardownForm({
  platforms,
  cost,
  sample,
  disabled,
  maxChars,
}: {
  platforms: ReadonlyArray<{ id: string; label: string }>;
  cost: number;
  sample: boolean;
  disabled: boolean;
  maxChars: number;
}) {
  const [state, action] = useActionState<TeardownFormState, FormData>(createTeardownAction, { error: null });
  const [competitor, setCompetitor] = useState("");
  const [platform, setPlatform] = useState("meta");
  const [adText, setAdText] = useState("");

  return (
    <form action={action} className="panel flex flex-col gap-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="eyebrow">New teardown</span>
          <h2 className="m-0 text-[16px] font-semibold tracking-[-.3px]">Paste a competitor’s ad</h2>
        </div>
        <button
          type="button"
          className="border-0 bg-transparent p-0 text-[12px] font-semibold text-orange hover:underline disabled:opacity-50"
          disabled={disabled}
          onClick={() => {
            setCompetitor(EXAMPLE.competitor);
            setPlatform(EXAMPLE.platform);
            setAdText(EXAMPLE.adText);
          }}
        >
          Try an example
        </button>
      </div>

      {state.error ? (
        <div role="alert" className="rounded-[7px] border border-[#f0c9c2] bg-[#fdf1ee] px-4 py-3 text-[13px] text-[#b4382a]">
          {state.error}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-semibold">
            Competitor <span className="font-normal text-muted">optional</span>
          </span>
          <input name="competitor" maxLength={80} value={competitor} onChange={(e) => setCompetitor(e.target.value)} placeholder="Who ran it" className={`${fieldClass} h-11`} disabled={disabled} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[12px] font-semibold">
            Landing page <span className="font-normal text-muted">optional</span>
          </span>
          <input name="url" type="text" inputMode="url" maxLength={500} placeholder="https://competitor.example/offer" className={`${fieldClass} h-11`} disabled={disabled} />
        </label>
      </div>

      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className="mb-1.5 p-0 text-[12px] font-semibold">Where you saw it</legend>
        <div className="flex flex-wrap gap-1.5">
          {platforms.map((p) => (
            <label key={p.id} className={chipClass}>
              <input type="radio" name="platform" value={p.id} checked={platform === p.id} onChange={() => setPlatform(p.id)} className="sr-only" disabled={disabled} />
              {p.id !== "other" ? <PlatformLogo name={p.id} size={13} /> : null}
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1.5">
        <span className="flex items-baseline justify-between text-[12px] font-semibold">
          <span>Ad copy</span>
          <span className={`tabular font-normal ${adText.length > maxChars ? "text-[#b4382a]" : "text-muted"}`}>
            {adText.length.toLocaleString("en-US")}/{maxChars.toLocaleString("en-US")}
          </span>
        </span>
        <textarea
          name="adText"
          required
          rows={8}
          value={adText}
          onChange={(e) => setAdText(e.target.value)}
          placeholder="Paste the headline, the primary text and the call to action. Describe the visual in a line if it matters."
          className={`${fieldClass} min-h-[180px] py-3 leading-relaxed`}
          disabled={disabled}
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <span className="max-w-[46ch] text-[12px] text-muted">
          {sample
            ? "No text model is connected, so you get a labelled sample teardown for free."
            : "Get the hook, angle, offer and proof, a scorecard, its weak spots and three counter-angles for your brand."}
        </span>
        <PendingButton className="btn btn-orange h-11" pendingLabel="Reading the ad…" disabled={disabled}>
          Tear it down{cost ? ` · ${cost} credit` : ""} <span aria-hidden="true">↗︎</span>
        </PendingButton>
      </div>
    </form>
  );
}
