import { useEffect, useState } from "react";
import { z } from "zod";
import {
  type AlbumTypographyProfile, type TypographyDirection, type TypographyOverride, type TypographyRole,
  catalogFont, feedbackRequest, fontCovers, fontId as catalogCursor, material, neutralDirection,
} from "../../shared/typography";
import { readSessionToken } from "../session-token";
import { type AlbumFont, albumFonts } from "./album-fonts";
import { TypographyTitle } from "./TypographyTitle";
import {
  typographyAsset, typographyDisplayCaption, typographyJson, typographyPresentation, useSelectedFontResult,
  useTypographyFont, type LyricFontRole, type TypographyPreferenceScope, type useLyricTypographyPreferences, type useTypographyPreference,
} from "./typography";

const catalogResponse = z.object({ fonts: z.array(catalogFont).max(30), next: catalogCursor.optional() });
type CatalogFont = z.infer<typeof catalogFont>;
const specimensPerPage = 6;

const roleLabels = {
  "album-title": "Album title", "track-title": "Track title", "artist-name": "Artist name",
  "primary-lyrics": "Primary lyrics", "secondary-lyrics": "Background lyrics",
  translation: "Translation", romanization: "Romanization",
} satisfies Record<TypographyRole, string>;

const customizeLabels = {
  "album-title": "Customize album typography", "track-title": "Customize track typography",
  "artist-name": "Customize artist typography", "primary-lyrics": "Customize primary lyrics",
  "secondary-lyrics": "Customize background lyrics", translation: "Customize translation", romanization: "Customize romanization",
} satisfies Record<TypographyRole, string>;

const scopeLabels = {
  track: "This track", album: "This album", artist: "This artist", global: "All recordings",
} satisfies Record<TypographyPreferenceScope, string>;

function TypefaceSpecimen({ candidate, text, coverageText, isRecommended, active, onSelect }: {
  candidate: CatalogFont;
  text: string;
  coverageText: string;
  isRecommended: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const { font, failed } = useSelectedFontResult(candidate.id);
  const sample = useTypographyFont(font, text);
  const supportsTitle = !font || fontCovers(font, coverageText.normalize("NFC"));
  const provider = candidate.provider === "google-fonts" ? "Google Fonts" : candidate.provider;
  return <button type="button" className="album-typeface-specimen" aria-pressed={active} disabled={!sample.family || !supportsTitle} onClick={onSelect}>
    <span>{candidate.family} · {candidate.variant}</span>
    {sample.family && supportsTitle ? <span className="album-typeface-title" aria-hidden="true">
      <TypographyTitle text={text} direction={neutralDirection} face={font} family={sample.family} />
    </span> : <small>{!supportsTitle ? "Missing characters for this title" :
      failed || sample.failed ? "Preview unavailable" : "Loading preview…"}</small>}
    <small>{[candidate.classification, provider, isRecommended && "Recommended"].filter(Boolean).join(" · ")}</small>
  </button>;
}

function TypefacePicker({ text, coverageText, alternatives, fontId, onSelect }: {
  text: string;
  coverageText: string;
  alternatives: readonly CatalogFont[];
  fontId?: string;
  onSelect: (fontId?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [previous, setPrevious] = useState<(string | undefined)[]>([]);
  const [after, setAfter] = useState<string>();
  const [catalog, setCatalog] = useState<{ query: string; after?: string; result?: z.infer<typeof catalogResponse> }>();
  const term = query.trim();

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
      const params = new URLSearchParams({ q: term });
      if (after) params.set("after", after);
      void typographyJson(`catalog?${params}`, signal).then((result) => {
        if (!controller.signal.aborted) setCatalog({ query: term, after, result: catalogResponse.parse(result) });
      }).catch(() => {
        if (!controller.signal.aborted) setCatalog({ query: term, after });
      });
    }, 230);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [after, term]);

  const settled = catalog?.query === term && catalog.after === after;
  const result = settled ? catalog.result : undefined;
  const recommendations = term || after ? [] : alternatives;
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
        setPrevious([]);
        setAfter(undefined);
        setPage(0);
      }} /></label>
    <button type="button" className="album-typeface-automatic" aria-pressed={!fontId} onClick={() => onSelect()}>Automatic typeface</button>
    <div role="status">
      {!settled ? "Searching font catalog…" : !result ? "Font catalog unavailable." :
        !choices.length ? "No matching typefaces." : `Showing ${Math.min(specimensPerPage, choices.length - first)} typefaces.`}
    </div>
    <div className="album-typeface-choices">
      {choices.slice(first, first + specimensPerPage).map((font) => <TypefaceSpecimen key={font.id} candidate={font}
        text={text} coverageText={coverageText} isRecommended={recommended.has(font.id)} active={fontId === font.id} onSelect={() => onSelect(font.id)} />)}
    </div>
    {(pageCount > 1 || previous.length > 0 || result?.next) && <div className="studio-actions">
      <button type="button" disabled={!settled || (currentPage === 0 && previous.length === 0)} onClick={() => {
        if (currentPage > 0) setPage(currentPage - 1);
        else {
          setAfter(previous.at(-1));
          setPrevious(previous.slice(0, -1));
          setPage(Number.POSITIVE_INFINITY);
        }
      }}>Previous typefaces</button>
      <button type="button" disabled={!settled || (currentPage >= pageCount - 1 && !result?.next)} onClick={() => {
        if (currentPage < pageCount - 1) setPage(currentPage + 1);
        else {
          setPrevious([...previous, after]);
          setAfter(result?.next);
          setPage(0);
        }
      }}>More typefaces</button>
    </div>}
  </>;
}

export function TypographyInspector({ text, coverageText = text, profile, titleRole = "album-title", provisional, reviewedTitle, observed, fallback = "sans", accessible = false, preference, getToken }: {
  text: string;
  coverageText?: string;
  profile: AlbumTypographyProfile | null | undefined;
  titleRole?: TypographyRole;
  provisional?: TypographyDirection;
  observed?: Parameters<typeof typographyPresentation>[5];
  fallback?: AlbumFont;
  accessible?: boolean;
  reviewedTitle?: { family: string; fontFamily: string; source: string; sourceLabel: string; licenseUrl: string };
  preference: ReturnType<typeof useTypographyPreference>;
  getToken?: () => Promise<string | null>;
}) {
  const isLyricRole = titleRole !== "album-title" && titleRole !== "track-title" && titleRole !== "artist-name";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TypographyOverride>({});
  const [editingTarget, setEditingTarget] = useState<{
    scope: TypographyPreferenceScope; id: string; account: typeof preference.account;
  }>();
  const currentTarget = editingTarget && preference.ids[editingTarget.scope] === editingTarget.id &&
    preference.account === editingTarget.account ? editingTarget : undefined;
  function editScope(scope: TypographyPreferenceScope) {
    const id = preference.ids[scope];
    if (!id || !preference.ready) return;
    setEditingTarget({ scope, id, account: preference.account });
    setDraft(preference.valueAt(scope) ?? {});
  }
  const [notice, setNotice] = useState("");
  const [reporting, setReporting] = useState(false);
  const [saving, setSaving] = useState(false);
  const choice = editing ? Object.values(draft).some((value) => value !== undefined) ? draft : null : preference.value;
  const reviewed = choice ? undefined : reviewedTitle;
  const { font: selected, failed: selectionFailed } = useSelectedFontResult(choice?.fontId);
  const display = typographyPresentation(profile, titleRole, provisional, choice, selected, reviewed ? undefined : observed, text);
  const loaded = useTypographyFont(display.font, text, accessible ? undefined : display.direction.letterCase);
  const selectedReady = selected?.id === draft.fontId && Boolean(loaded.family) && !loaded.failed && Boolean(selected && fontCovers(selected, coverageText.normalize("NFC")));
  const alternatives = profile?.roles[titleRole]?.alternatives ?? [];
  const identification = profile?.roles[titleRole]?.identification;

  async function save(value: TypographyOverride | null) {
    if (!currentTarget) return;
    setSaving(true);
    const success = await preference.save(value, currentTarget.scope, currentTarget.id);
    setNotice(success ? (value ? "Typography saved." : preference.available.length > 1
      ? "Typography preference cleared for this scope." : "Automatic typography restored.") : "Typography could not be saved.");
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
      <p>Reviewed display typeface{titleRole === "track-title" ? " for the track title" : ""} · {reviewed.family}</p>
      {titleRole === "album-title" && <>
        <p><a href={reviewed.source} rel="noreferrer" target="_blank">{reviewed.sourceLabel}</a></p>
        <a href={reviewed.licenseUrl}>Font license</a>
      </>}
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
    {!editing && preference.available.length > 0 && <button type="button" disabled={!preference.ready} onClick={() => {
      const initial = preference.scope ?? preference.defaultScope;
      if (!initial) return;
      editScope(initial);
      setNotice("");
      setEditing(true);
    }}>{customizeLabels[titleRole]}</button>}
    {preference.failed && <button type="button" onClick={preference.retry}>Retry loading typography preferences</button>}
    {editing && <fieldset disabled={saving}>
      <legend>{roleLabels[titleRole]} typography</legend>
      {preference.available.length > 1 && <label>Apply to <select value={editingTarget?.scope} disabled={!preference.ready} onChange={(event) => {
        const next = preference.available.find((name) => name === event.currentTarget.value);
        if (next) editScope(next);
      }}>
        {preference.available.map((name) => <option key={name} value={name}>{scopeLabels[name]}</option>)}
      </select></label>}
      <TypefacePicker text={text} coverageText={coverageText} alternatives={alternatives} fontId={draft.fontId}
        onSelect={(fontId) => setDraft({ ...draft, fontId })} />
      {!isLyricRole && <>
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
      </>}
      {draft.fontId && !selectedReady && <p role="status">{selectionFailed || (selected && (loaded.failed || !fontCovers(selected, coverageText.normalize("NFC"))))
        ? "This typeface cannot display this text." : "Loading selected typeface…"}</p>}
      {!currentTarget && <p role="status">The typography settings changed. Reopen the editor to continue.</p>}
      <div className="studio-actions">
        <button type="button" disabled={!currentTarget || !preference.ready || Boolean(draft.fontId && !selectedReady)}
          onClick={() => { void save(choice); }}>Save typography</button>
        <button type="button" disabled={!currentTarget || !preference.ready} onClick={() => { void save(null); }}>{preference.available.length > 1
          ? "Clear this preference" : "Restore automatic typography"}</button>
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

export function LyricTypographyInspectors({ lyricsTypography, profile, accessible }: {
  lyricsTypography: ReturnType<typeof useLyricTypographyPreferences>;
  profile?: AlbumTypographyProfile | null;
  accessible: boolean;
}) {
  const roles = (Object.keys(lyricsTypography.samples) as LyricFontRole[])
    .filter((role) => lyricsTypography.preferences[role].available.length > 0);
  if (!roles.length) return null;
  return <details className="album-lyric-typography">
    <summary>Lyric typefaces</summary>
    {roles.map((role) => <TypographyInspector key={role} titleRole={role}
      text={lyricsTypography.samples[role].preview} coverageText={lyricsTypography.samples[role].coverage}
      preference={lyricsTypography.preferences[role]} profile={profile} accessible={accessible} />)}
  </details>;
}
