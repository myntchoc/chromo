import { useEffect, useState } from "react";
import { z } from "zod";
import {
  type AlbumTypographyProfile, type TypographyDirection, type TypographyOverride,
  catalogFont, feedbackRequest, fontCovers, material, neutralDirection,
} from "../../shared/typography";
import { readSessionToken } from "../session-token";
import { type AlbumFont, albumFonts } from "./album-fonts";
import { TypographyTitle } from "./TypographyTitle";
import {
  typographyAsset, typographyDisplayCaption, typographyJson, typographyPresentation, useSelectedFontResult,
  useTypographyFont, type useTypographyPreference,
} from "./typography";

const catalogResponse = z.object({ fonts: z.array(catalogFont).max(30) });
type CatalogFont = z.infer<typeof catalogFont>;
const specimensPerPage = 6;

function TypefaceSpecimen({ candidate, text, isRecommended, active, onSelect }: {
  candidate: CatalogFont;
  text: string;
  isRecommended: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const { font, failed } = useSelectedFontResult(candidate.id);
  const sample = useTypographyFont(font, text);
  const supportsTitle = !font || fontCovers(font, text.normalize("NFC"));
  const provider = candidate.provider === "google-fonts" ? "Google Fonts" : candidate.provider;
  return <button type="button" className="album-typeface-specimen" aria-pressed={active} disabled={!sample.family} onClick={onSelect}>
    <span>{candidate.family} · {candidate.variant}</span>
    {sample.family ? <span className="album-typeface-title" aria-hidden="true">
      <TypographyTitle text={text} direction={neutralDirection} face={font} family={sample.family} />
    </span> : <small>{!supportsTitle ? "Missing characters for this title" :
      failed || sample.failed ? "Preview unavailable" : "Loading preview…"}</small>}
    <small>{[candidate.classification, provider, isRecommended && "Recommended"].filter(Boolean).join(" · ")}</small>
  </button>;
}

function TypefacePicker({ text, alternatives, fontId, onSelect }: {
  text: string;
  alternatives: readonly CatalogFont[];
  fontId?: string;
  onSelect: (fontId?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [catalog, setCatalog] = useState<{ query: string; fonts?: CatalogFont[] }>();
  const term = query.trim();

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
      void typographyJson(`catalog?q=${encodeURIComponent(term)}`, signal).then((result) => {
        if (!controller.signal.aborted) setCatalog({ query: term, fonts: catalogResponse.parse(result).fonts });
      }).catch(() => {
        if (!controller.signal.aborted) setCatalog({ query: term });
      });
    }, 230);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [term]);

  const result = catalog?.query === term ? catalog : undefined;
  const recommendations = term ? [] : alternatives;
  const options = new Map(result?.fonts?.map((font) => [font.id, font]));
  const recommended = new Set(recommendations.map((font) => font.id));
  const choices = [...recommendations.map((font) => options.get(font.id) ?? font),
    ...(result?.fonts?.filter(({ id }) => !recommended.has(id)) ?? [])];
  const pageCount = Math.ceil(choices.length / specimensPerPage);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const first = currentPage * specimensPerPage;

  return <>
    <label>Search the font catalog <input type="search" maxLength={80} value={query}
      placeholder="e.g. serif italic or sans 700" onChange={(event) => {
        setQuery(event.currentTarget.value);
        setPage(0);
      }} /></label>
    <button type="button" className="album-typeface-automatic" aria-pressed={!fontId} onClick={() => onSelect()}>Automatic typeface</button>
    <div role="status">
      {!result ? "Searching font catalog…" : !result.fonts ? "Font catalog unavailable." :
        !choices.length ? "No matching typefaces." : `Showing ${first + 1}–${Math.min(first + specimensPerPage, choices.length)} of ${choices.length} typefaces.`}
    </div>
    <div className="album-typeface-choices">
      {choices.slice(first, first + specimensPerPage).map((font) => <TypefaceSpecimen key={font.id} candidate={font}
        text={text} isRecommended={recommended.has(font.id)} active={fontId === font.id} onSelect={() => onSelect(font.id)} />)}
    </div>
    {pageCount > 1 && <div className="studio-actions">
      <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous typefaces</button>
      <button type="button" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)}>More typefaces</button>
    </div>}
  </>;
}

export function TypographyInspector({ text, profile, titleRole = "album-title", provisional, reviewedTitle, observed, fallback = "sans", accessible = false, preference, getToken }: {
  text: string;
  profile: AlbumTypographyProfile | null | undefined;
  titleRole?: "album-title" | "track-title";
  provisional?: TypographyDirection;
  observed?: Parameters<typeof typographyPresentation>[5];
  fallback?: AlbumFont;
  accessible?: boolean;
  reviewedTitle?: { family: string; fontFamily: string; source: string; sourceLabel: string; licenseUrl: string };
  preference: ReturnType<typeof useTypographyPreference>;
  getToken?: () => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TypographyOverride>({});
  const [notice, setNotice] = useState("");
  const [reporting, setReporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const choice = editing ? Object.values(draft).some((value) => value !== undefined) ? draft : null : preference.value;
  const reviewed = choice ? undefined : reviewedTitle;
  const { font: selected, failed: selectionFailed } = useSelectedFontResult(choice?.fontId);
  const display = typographyPresentation(profile, titleRole, provisional, choice, selected, reviewed ? undefined : observed, text);
  const loaded = useTypographyFont(display.font, text, accessible ? undefined : display.direction.letterCase);
  const selectedReady = selected?.id === draft.fontId && Boolean(loaded.family) && !loaded.failed;
  const alternatives = profile?.roles[titleRole]?.alternatives ?? [];
  const identification = profile?.roles[titleRole]?.identification;

  async function save(value: TypographyOverride | null) {
    setSaving(true);
    const success = await preference.save(value);
    setNotice(success ? (value ? "Typography saved." : "Automatic typography restored.") : "Typography could not be saved.");
    setSaving(false);
    if (success) setEditing(false);
  }

  const baseTypeface = albumFonts[fallback];
  return <div className="album-inspector-typography" data-profile-id={profile?.id}>
    <div className="album-typography-preview" style={{ fontFamily: reviewed?.fontFamily ?? baseTypeface.family, fontStyle: baseTypeface.style }}>
      <TypographyTitle text={text} direction={display.direction} face={display.font} family={loaded.family}
        axes={display.axes} lettering={display.lettering} bundledFont={display.bundledFont} accessible={accessible} />
    </div>
    {reviewed ? <>
      <p>Reviewed display typeface · {reviewed.family}</p>
      <p><a href={reviewed.source} rel="noreferrer" target="_blank">{reviewed.sourceLabel}</a></p>
      <a href={reviewed.licenseUrl}>Font license</a>
    </> : <p>{typographyDisplayCaption(display, loaded.family, { fallback, accessible })}</p>}
    {display.sameFamilyOriginal && <p>Original typeface: {display.sameFamilyOriginal.family} {display.sameFamilyOriginal.variant}</p>}
    {display.substitute && <>
      <p>Original typeface: {display.substitute.originalFamily}</p>
      {loaded.family && <p>{display.substitute.reason}</p>}
    </>}
    {display.font && <a href={typographyAsset(display.font.notice)}>Font license</a>}
    {identification && <details>
      <summary>{identification.status === "conflicting" ? "Conflicting typeface attributions" :
        identification.status === "proposed" ? "Unconfirmed typeface evidence" :
        identification.status === "custom" ? "Documented custom lettering" :
        identification.letteringTreatment === "modified-typeface" ? "Verified base typeface for modified lettering" :
        "Typeface evidence"}</summary>
      <ul>{identification.claims.map((claim) =>
        <li key={`${claim.source}:${claim.fontId}:${claim.tier}:${claim.citedOn}`}><a href={claim.source} rel="noreferrer" target="_blank">{claim.note}</a></li>)}</ul>
    </details>}
    {!editing && preference.release && <button type="button" onClick={() => {
      setDraft(preference.value ?? {});
      setNotice("");
      setEditing(true);
    }}>Customize {titleRole === "album-title" ? "album" : "track"} typography</button>}
    {editing && <fieldset disabled={saving}>
      <legend>{titleRole === "album-title" ? "Album title typography" : "Track title typography"}</legend>
      <TypefacePicker text={text} alternatives={alternatives} fontId={draft.fontId}
        onSelect={(fontId) => setDraft({ ...draft, fontId })} />
      <label>Material <select value={draft.material ?? ""} onChange={(event) => {
        const result = material.safeParse(event.currentTarget.value);
        setDraft({ ...draft, material: result.success ? result.data : undefined });
      }}>
        <option value="">Automatic material</option>
        {material.options.map((name) => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>Letter spacing <input type="range" min={-.035} max={.08} step={.005}
        value={draft.tracking ?? display.direction.tracking}
        onChange={(event) => setDraft({ ...draft, tracking: event.currentTarget.valueAsNumber })} /></label>
      <label>Texture <input type="range" min={0} max={1} step={.05}
        value={draft.texture ?? display.direction.texture}
        onChange={(event) => setDraft({ ...draft, texture: event.currentTarget.valueAsNumber })} /></label>
      {draft.fontId && !selectedReady && <p role="status">{selectionFailed || (selected && loaded.failed)
        ? "This typeface cannot display the title." : "Loading selected typeface…"}</p>}
      <div className="studio-actions">
        <button type="button" disabled={Boolean(draft.fontId && !selectedReady)}
          onClick={() => { void save(choice); }}>Save typography</button>
        <button type="button" onClick={() => { void save(null); }}>Restore automatic typography</button>
        <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </fieldset>}
    {getToken && profile && titleRole === "album-title" && <details>
      <summary>Report a typography issue</summary>
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const report = feedbackRequest.safeParse({ release: profile.edition.key, role: titleRole,
          kind: values.get("kind"), text: values.get("text"), evidence: values.get("evidence") || undefined });
        if (!report.success) { setNotice("Enter a description and an HTTPS source if available."); return; }
        setReporting(true);
        const signal = AbortSignal.timeout(6_000);
        void readSessionToken(getToken, signal).then(async (token) => {
          if (!token) throw new Error("Session expired");
          await typographyJson("feedback", signal, { method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify(report.data),
          });
          form.reset();
          setNotice("Typography feedback sent.");
        }).catch(() => setNotice("Typography feedback could not be sent.")).finally(() => setReporting(false));
      }}>
        <label>Report type <select name="kind">
          <option value="factual-correction">Typeface attribution</option>
          <option value="candidate-rejection">Candidate mismatch</option>
          <option value="rendering-quality">Rendering issue</option>
        </select></label>
        <label>Description <textarea name="text" required minLength={3} maxLength={800} /></label>
        <label>Evidence link (optional) <input type="url" name="evidence" maxLength={2048} /></label>
        <button type="submit" disabled={reporting}>Send feedback</button>
      </form>
    </details>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
