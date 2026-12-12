import { z } from "zod";
import { publisherAlbumUrl } from "../shared/open-album-artwork";
import type { ExportedPlaylist, PlaylistEntry } from "../shared/playlists";
import { maxPlaylistPagesPerRequest, playlistBatchBudgetMs, type PlaylistImport, type PlaylistImportError } from "./playlist-import";

const youtubeEndpoint = "https://www.googleapis.com/youtube/v3/";
const entryFields = z.object({
  id: z.string().min(1).max(300),
  snippet: z.object({
    title: z.string().min(1).max(300),
    playlistId: z.string().min(1).max(80).optional(),
    videoOwnerChannelId: z.string().optional(),
    videoOwnerChannelTitle: z.string().min(1).max(300).optional(),
    resourceId: z.object({ videoId: z.string().min(1).max(300).optional() }).optional(),
  }).optional(),
  status: z.object({ privacyStatus: z.string() }).optional(),
});
const itemPage = z.object({
  items: z.array(entryFields).max(50),
  nextPageToken: z.string().min(1).max(1024).optional(),
});
const playlistPage = z.object({
  items: z.array(z.object({ snippet: z.object({ title: z.string().min(1).max(300) }) })).max(1),
});
const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const videoDetails = z.object({
  id: videoId,
  contentDetails: z.object({ duration: z.string().max(64).optional() }).optional(),
  status: z.object({ embeddable: z.boolean().optional(), privacyStatus: z.string().optional() }).optional(),
  snippet: z.object({
    title: z.string().optional(), channelId: z.string().optional(), channelTitle: z.string().optional(),
    liveBroadcastContent: z.string().optional(), description: z.string().optional(),
  }).optional(),
});
const videosPage = z.object({ items: z.array(videoDetails).max(50) });
const youtubeError = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })) }) });

type YoutubeResponse = { kind: "ok"; payload: unknown } | { kind: "error"; code: PlaylistImportError };
type VideoDetails = z.infer<typeof videoDetails>;
type YoutubeCredential = string | { accessToken: string };
type PlaylistRow = { entry: PlaylistEntry; ownerChannelId?: string };

async function youtubeRequest(
  resource: "playlists" | "playlistItems" | "videos", params: Record<string, string>,
  credential: YoutubeCredential, fetcher: typeof fetch, signal: AbortSignal,
): Promise<YoutubeResponse> {
  const target = new URL(resource, youtubeEndpoint);
  target.search = new URLSearchParams(params).toString();
  const auth: Record<string, string> = { accept: "application/json" };
  if (typeof credential === "string") auth["x-goog-api-key"] = credential;
  else auth.authorization = `Bearer ${credential.accessToken}`;
  try {
    const response = await fetcher(target, {
      headers: auth,
      redirect: "error",
      signal,
    });
    if (response.ok) return { kind: "ok", payload: await response.json() };
    if (response.status === 401 && typeof credential !== "string") return { kind: "error", code: "youtube_reauthorize" };
    if (response.status === 429) return { kind: "error", code: "provider_rate_limited" };
    if (response.status === 404) return { kind: "error", code: "playlist_not_found" };
    if (response.status === 403) {
      const detail = youtubeError.safeParse(await response.json().catch(() => undefined));
      const reasons = detail.success ? detail.data.error.errors.map(({ reason }) => reason) : [];
      if (reasons.some((reason) => ["quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded"].includes(reason))) {
        return { kind: "error", code: "provider_rate_limited" };
      }
      if (reasons.some((reason) => ["accessNotConfigured", "keyInvalid", "ipRefererBlocked"].includes(reason))) {
        return { kind: "error", code: "provider_unavailable" };
      }
      return { kind: "error", code: "playlist_forbidden" };
    }
  } catch {
    return { kind: "error", code: "provider_unavailable" };
  }
  return { kind: "error", code: "provider_unavailable" };
}

function durationMs(value: string | undefined) {
  const match = value?.match(/^P(?:(\d{1,9})D)?(?:T(?=\d)(?:(\d{1,9})H)?(?:(\d{1,9})M)?(?:(\d{1,9})S)?)?$/);
  if (!match) return undefined;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  const ms = (Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
  return ms > 0 && Number.isSafeInteger(ms) ? ms : undefined;
}

function albumLinkWords(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function recordingEdition(description: string | undefined, title: string) {
  if (!description) return;
  const links = new Set<string>();
  for (const [, album, link] of description.matchAll(/^\s*(?:download|buy|stream|listen to) (?:(?:this|the) (?:recording|album|audio files)(?: +\([^()\r\n]{1,60}\))?\s*:?|the entire [^:\r\n]{1,150}:|the ([^():<>\r\n]{2,120}?)(?: +\([^()\r\n]{1,60}\))? *:)\s*(https?:\/\/[^\s<>]+)/gim)) {
    const url = publisherAlbumUrl.safeParse(link?.replace(/^http:/i, "https:")).data;
    if (!url) continue;
    if (album) {
      // Descriptions may also promote other releases. Corroborate a named link before keeping it.
      const label = albumLinkWords(album);
      const slug = albumLinkWords(url.slice(url.lastIndexOf("/") + 1));
      if (!label || !` ${albumLinkWords(title)} `.includes(` ${label} `)
        || !` ${slug} `.includes(` ${label} `)) continue;
    }
    links.add(url);
  }
  if (links.size === 1) return [...links][0];
}

function artTrackMetadata({ entry, ownerChannelId }: PlaylistRow, snippet: VideoDetails["snippet"]) {
  if (!snippet?.description || !snippet.title || !snippet.channelTitle || !entry.channel ||
      !ownerChannelId || !/^UC[A-Za-z0-9_-]{22}$/.test(ownerChannelId) || snippet.channelId !== ownerChannelId) return;

  const textKey = (value: string) => value.normalize("NFC").trim().toLowerCase();
  const title = textKey(entry.title);
  const channel = textKey(entry.channel);
  if (textKey(snippet.title) !== title || textKey(snippet.channelTitle) !== channel) return;

  const lines = snippet.description.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const [provider, credits, album, rights, release] = lines;
  if (!provider?.startsWith("Provided to YouTube by ") || !credits || !album ||
      !/^℗ \d{4} \S/.test(rights ?? "") || !/^Released on: \d{4}-\d{2}-\d{2}$/.test(release ?? "") ||
      lines.at(-1) !== "Auto-generated by YouTube." ||
      lines.slice(1, -1).some((line) => /^(?:Provided to YouTube by |Auto-generated by YouTube\.)/.test(line))) return;

  const [track, artist, ...otherCredits] = credits.split(" · ");
  const validLabel = (value: string) => value.length <= 300 && /[\p{L}\p{N}]/u.test(value) &&
    !/[<>\p{C}]|https?:\/\//iu.test(value);
  if (!track || !artist || otherCredits.length || textKey(track) !== title ||
      !validLabel(artist) || !validLabel(album) ||
      textKey(artist) !== channel.replace(/ - topic$/, "")) return;
  // Channel titles and descriptions are user-editable, so these labels never establish an edition.
  return { artist: artist.trim(), album };
}

function withVideoDetails(row: PlaylistRow, video: VideoDetails | null | undefined): PlaylistEntry {
  const { entry } = row;
  if (entry.availability !== "listed") return entry;
  if (video === null || video?.status?.privacyStatus === "private") return { ...entry, availability: "unavailable" };
  const live = video?.snippet?.liveBroadcastContent;
  const broadcast = live === "live" || live === "upcoming" ? live : undefined;
  const publicRecording = video?.status?.privacyStatus === "public" && !broadcast;
  const edition = publicRecording ? recordingEdition(video.snippet?.description, entry.title) : undefined;
  return {
    ...entry,
    ...(publicRecording && artTrackMetadata(row, video.snippet)),
    youtubeVideo: { embedAllowed: video?.status?.embeddable, broadcast, ...(edition ? { publisherAlbumUrl: edition } : {}) },
    durationMs: broadcast ? undefined : durationMs(video?.contentDetails?.duration),
  };
}

export async function importYoutubePlaylist(
  id: string, credential: YoutubeCredential, fetcher = fetch, signal = AbortSignal.timeout(8000), pageToken?: string,
): Promise<PlaylistImport> {
  const yieldAt = Date.now() + playlistBatchBudgetMs;
  const meta = await youtubeRequest("playlists", { part: "snippet", id, fields: "items(snippet/title)" }, credential, fetcher, signal);
  if (meta.kind === "error") return meta;
  const metadata = playlistPage.safeParse(meta.payload);
  if (!metadata.success) return { kind: "error", code: "provider_unavailable" };
  const title = metadata.data.items[0]?.snippet.title;
  if (!title) return { kind: "error", code: "playlist_not_found" };

  const entries: PlaylistRow[] = [];
  const videoCache = new Map<string, VideoDetails | null>();
  const playlist = (): ExportedPlaylist => ({
    title, origin: { provider: "youtube", id },
    entries: entries.map((row) => withVideoDetails(row, videoCache.get(row.entry.id))),
  });
  const partialOrError = (code: PlaylistImportError): PlaylistImport => entries.length
    ? { kind: "imported", completion: "partial", playlist: playlist(), issue: code }
    : { kind: "error", code };
  const seen = new Set(pageToken ? [pageToken] : []);
  let next = pageToken;
  for (let i = 0; i < maxPlaylistPagesPerRequest; i++) {
    const result = await youtubeRequest("playlistItems", {
      part: "snippet,status",
      playlistId: id,
      maxResults: "50",
      fields: "nextPageToken,items(id,snippet(playlistId,title,videoOwnerChannelId,videoOwnerChannelTitle,resourceId/videoId),status/privacyStatus)",
      ...(next ? { pageToken: next } : {}),
    }, credential, fetcher, signal);
    if (result.kind === "error") return partialOrError(result.code);
    const parsed = itemPage.safeParse(result.payload);
    if (!parsed.success || parsed.data.items.some((item) => {
      const playlistId = item.snippet?.playlistId;
      return playlistId !== id && (pageToken !== undefined || playlistId !== undefined);
    })) {
      return partialOrError("provider_unavailable");
    }
    next = parsed.data.nextPageToken;
    if (next && (seen.has(next) || parsed.data.items.length === 0)) {
      return partialOrError("provider_unavailable");
    }
    const pageEntries = parsed.data.items.map((item): PlaylistRow => {
      const video = videoId.safeParse(item.snippet?.resourceId?.videoId).data;
      const title = item.snippet?.title ?? "Unavailable video";
      const unavailable = !video || item.status?.privacyStatus === "private" || ["Private video", "Deleted video"].includes(title);
      return {
        entry: {
          source: "youtube", id: video ?? item.id, title,
          channel: item.snippet?.videoOwnerChannelTitle,
          availability: unavailable ? "unavailable" : "listed",
        },
        ownerChannelId: item.snippet?.videoOwnerChannelId,
      };
    });
    entries.push(...pageEntries);
    const unchecked = new Set(pageEntries.flatMap(({ entry }) =>
      entry.availability === "listed" && !videoCache.has(entry.id) ? [entry.id] : []));
    if (unchecked.size) {
      const videoResult = await youtubeRequest("videos", {
        part: "contentDetails,status,snippet",
        id: [...unchecked].join(","),
        fields: "items(id,contentDetails/duration,status(embeddable,privacyStatus),snippet(title,channelId,channelTitle,liveBroadcastContent,description))",
      }, credential, fetcher, signal);
      if (videoResult.kind === "error") return partialOrError(videoResult.code);
      const checked = videosPage.safeParse(videoResult.payload);
      if (!checked.success || checked.data.items.some((video) => !unchecked.has(video.id))) {
        return partialOrError("provider_unavailable");
      }
      for (const id of unchecked) videoCache.set(id, null);
      for (const video of checked.data.items) videoCache.set(video.id, video);
    }
    if (!next) return { kind: "imported", completion: "complete", playlist: playlist() };
    seen.add(next);
    if (Date.now() >= yieldAt) break;
  }
  return {
    kind: "imported", completion: "partial", playlist: playlist(),
    continuation: next ? { provider: "youtube", pageToken: next } : undefined,
  };
}
