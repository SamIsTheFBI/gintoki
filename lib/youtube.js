const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);

const RESERVED_TOP_SEGMENTS = new Set([
  'watch',
  'results',
  'feed',
  'playlist',
  'shorts',
  'live',
  'gaming',
  'premium',
  'account',
  'clip',
  'post',
  'hashtag',
  'podcasts',
  'courses',
  'howyoutubeworks',
  'creators',
  'ads',
  'about',
  't',
  'redirect',
  'embed',
  'attribution_link',
]);

const CHANNEL_TAB_SEGMENTS = new Set([
  'featured',
  'videos',
  'shorts',
  'streams',
  'live',
  'playlists',
  'community',
  'posts',
  'channels',
  'about',
  'releases',
  'podcasts',
  'courses',
  'store',
  'search',
]);

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const YT_INITIAL_DATA_MARKERS = [
  'var ytInitialData = ',
  'window["ytInitialData"] = ',
  "window['ytInitialData'] = ",
  'ytInitialData = ',
];

/**
 * Decode common HTML/XML entities without requiring DOMParser (safe in MV3 service worker).
 */
export function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Normalize a single YouTube channel URL or @handle into a canonical channel object.
 * Returns `{ url, label, dedupeKey, channelId? }` or `{ error }`.
 */
export function normalizeChannelInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    return { error: 'Please enter a YouTube channel URL.' };
  }

  let trimmed = rawInput.trim();
  if (!trimmed) {
    return { error: 'Please enter a YouTube channel URL.' };
  }

  // Strip surrounding angle brackets or quotes if pasted from markdown/text
  trimmed = trimmed.replace(/^[<"']+|[>"']+$/g, '').trim();

  if (trimmed.startsWith('@')) {
    const handlePart = trimmed.split(/[?#]/)[0].split('/')[0];
    if (handlePart.length < 2 || /\s/.test(handlePart)) {
      return { error: `Invalid handle: "${rawInput}"` };
    }
    return {
      url: `https://www.youtube.com/${handlePart}`,
      label: handlePart,
      dedupeKey: handlePart.toLowerCase(),
      channelId: null,
    };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^(?:www\.|m\.|music\.)?youtube\.com\//i.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return { error: `Not a valid YouTube channel URL: "${rawInput}"` };
    }
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return { error: `Invalid URL: "${rawInput}"` };
  }

  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return { error: `URL must be on youtube.com (got "${parsed.hostname}").` };
  }

  const segments = parsed.pathname
    .split('/')
    .map((s) => decodeURIComponent(s).trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return { error: 'Please enter a specific YouTube channel URL, not the homepage.' };
  }

  const first = segments[0];
  const firstLower = first.toLowerCase();

  if (first.startsWith('@')) {
    if (first.length < 2) {
      return { error: `Invalid handle in URL: "${rawInput}"` };
    }
    return {
      url: `https://www.youtube.com/${first}`,
      label: first,
      dedupeKey: first.toLowerCase(),
      channelId: null,
    };
  }

  if (firstLower === 'channel') {
    const id = segments[1];
    if (!id) {
      return { error: 'Missing channel ID after /channel/.' };
    }
    return {
      url: `https://www.youtube.com/channel/${id}`,
      label: id,
      dedupeKey: `channel:${id}`,
      channelId: id,
    };
  }

  if (firstLower === 'c' || firstLower === 'user') {
    const name = segments[1];
    if (!name) {
      return { error: `Missing channel name after /${firstLower}/.` };
    }
    return {
      url: `https://www.youtube.com/${firstLower}/${name}`,
      label: `${firstLower}/${name}`,
      dedupeKey: `${firstLower}:${name.toLowerCase()}`,
      channelId: null,
    };
  }

  if (RESERVED_TOP_SEGMENTS.has(firstLower)) {
    return {
      error: 'Please enter a YouTube channel URL (e.g. youtube.com/@handle), not a video or page URL.',
    };
  }

  // Legacy custom URL like youtube.com/Veritasium or youtube.com/Veritasium/videos
  if (segments.length === 1 || CHANNEL_TAB_SEGMENTS.has(segments[1].toLowerCase())) {
    return {
      url: `https://www.youtube.com/${first}`,
      label: first,
      dedupeKey: `legacy:${firstLower}`,
      channelId: null,
    };
  }

  return { error: `Unsupported YouTube URL format: "${rawInput}"` };
}

/**
 * Parse one or multiple channel URLs/handles separated by newlines, commas, or whitespace.
 */
export function parseMultiChannelInput(text) {
  if (!text || typeof text !== 'string') {
    return { valid: [], errors: ['Please enter at least one YouTube channel URL.'] };
  }

  const tokens = text
    .split(/[\r\n,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return { valid: [], errors: ['Please enter at least one YouTube channel URL.'] };
  }

  const valid = [];
  const errors = [];
  const seenKeys = new Set();

  for (const token of tokens) {
    const result = normalizeChannelInput(token);
    if (result.error) {
      errors.push(result.error);
    } else if (!seenKeys.has(result.dedupeKey)) {
      seenKeys.add(result.dedupeKey);
      valid.push(result);
    }
  }

  return { valid, errors };
}

/**
 * Extract a balanced JSON object literal immediately following any of the given marker strings.
 */
export function extractJsonObjectAfter(text, markers = YT_INITIAL_DATA_MARKERS) {
  if (!text || typeof text !== 'string') return null;

  for (const marker of markers) {
    const markerIdx = text.indexOf(marker);
    if (markerIdx === -1) continue;

    const startBrace = text.indexOf('{', markerIdx + marker.length);
    if (startBrace === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = startBrace; i < text.length; i++) {
      const ch = text[i];

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const slice = text.slice(startBrace, i + 1);
          try {
            return JSON.parse(slice);
          } catch {
            break;
          }
        }
      }
    }
  }

  return null;
}

/**
 * Extract channelId (UC...) and channelTitle from YouTube channel HTML / ytInitialData.
 */
export function extractChannelMetadataFromHtml(html, ytInitialData = null) {
  const data = ytInitialData || extractJsonObjectAfter(html);

  let channelId =
    data?.metadata?.channelMetadataRenderer?.externalId ||
    data?.header?.c4TabbedHeaderRenderer?.channelId ||
    data?.microformat?.microformatDataRenderer?.urlCanonical?.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/)?.[1] ||
    null;

  let channelTitle =
    data?.metadata?.channelMetadataRenderer?.title ||
    data?.header?.c4TabbedHeaderRenderer?.title ||
    data?.header?.pageHeaderRenderer?.pageTitle ||
    null;

  if (!channelId && typeof html === 'string') {
    const idMatch =
      html.match(/<meta\s+itemprop=["']identifier["']\s+content=["'](UC[a-zA-Z0-9_-]+)["']/i) ||
      html.match(/<link\s+rel=["']canonical["']\s+href=["']https?:\/\/www\.youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)["']/i) ||
      html.match(/"(?:channelId|externalId)":"(UC[a-zA-Z0-9_-]{20,})"/);
    if (idMatch) {
      channelId = idMatch[1];
    }
  }

  if (!channelTitle && typeof html === 'string') {
    const titleMatch =
      html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i) ||
      html.match(/<meta\s+name=["']title["']\s+content=["']([^"']+)["']/i);
    if (titleMatch) {
      channelTitle = decodeHtmlEntities(titleMatch[1]);
    }
  }

  return {
    channelId: channelId || null,
    channelTitle: channelTitle ? String(channelTitle).trim() : null,
  };
}

/**
 * Extract a video title from a YouTube renderer object.
 */
function readRendererTitle(renderer) {
  if (!renderer || typeof renderer !== 'object') return '';
  if (typeof renderer.title?.simpleText === 'string') {
    return renderer.title.simpleText.trim();
  }
  if (Array.isArray(renderer.title?.runs)) {
    return renderer.title.runs.map((r) => r?.text || '').join('').trim();
  }
  if (typeof renderer.headline?.simpleText === 'string') {
    return renderer.headline.simpleText.trim();
  }
  if (typeof renderer.accessibility?.accessibilityData?.label === 'string') {
    return renderer.accessibility.accessibilityData.label.trim();
  }
  if (typeof renderer.overlayMetadata?.primaryText?.content === 'string') {
    return renderer.overlayMetadata.primaryText.content.trim();
  }
  return '';
}

function rendererIsShort(renderer) {
  if (!renderer || typeof renderer !== 'object') return false;
  const navUrl = renderer.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url;
  if (typeof navUrl === 'string' && navUrl.startsWith('/shorts/')) {
    return true;
  }
  if (Array.isArray(renderer.thumbnailOverlays)) {
    for (const overlay of renderer.thumbnailOverlays) {
      if (overlay?.thumbnailOverlayTimeStatusRenderer?.style === 'SHORTS') {
        return true;
      }
    }
  }
  return false;
}

function extractShortsLockupVideoId(vm) {
  if (!vm || typeof vm !== 'object') return null;
  const fromTap = vm?.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
  if (fromTap && VIDEO_ID_RE.test(fromTap)) return fromTap;

  const fromUrl = vm?.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata?.url?.match?.(
    /\/shorts\/([a-zA-Z0-9_-]{11})/
  )?.[1];
  if (fromUrl) return fromUrl;

  const fromInline = vm?.inlinePlayerData?.onVisible?.innertubeCommand?.reelWatchEndpoint?.videoId;
  if (fromInline && VIDEO_ID_RE.test(fromInline)) return fromInline;

  const fromEntity = vm?.entityId?.match?.(/(?:shorts-shelf-item-|^)([a-zA-Z0-9_-]{11})$/)?.[1];
  if (fromEntity) return fromEntity;

  return null;
}

/**
 * Walk ytInitialData and collect playable video objects `{ videoId, title, isShort }`.
 * `mode`: `'videos'` (regular videos only), `'shorts'` (Shorts only), or `'all'`.
 */
export function extractVideosFromInitialData(
  ytInitialData,
  { mode = 'videos', includeShorts = false, forceShort = false } = {}
) {
  if (!ytInitialData || typeof ytInitialData !== 'object') return [];

  const effectiveMode = includeShorts && mode === 'videos' ? 'all' : mode;
  const wantRegular = effectiveMode === 'videos' || effectiveMode === 'all';
  const wantShorts = effectiveMode === 'shorts' || effectiveMode === 'all';

  const videos = [];
  const seen = new Set();
  const stack = [ytInitialData];
  const visited = new Set();

  const addVideo = (videoId, title, isShort = false) => {
    if (!videoId || !VIDEO_ID_RE.test(videoId) || seen.has(videoId)) return;
    if (isShort && !wantShorts) return;
    if (!isShort && !wantRegular) return;
    seen.add(videoId);
    videos.push({
      videoId,
      title: title || (isShort ? 'YouTube Short' : 'YouTube Video'),
      isShort,
    });
  };

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (visited.has(node)) continue;
    visited.add(node);

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        stack.push(node[i]);
      }
      continue;
    }

    for (const key of ['videoRenderer', 'gridVideoRenderer', 'playlistVideoRenderer', 'compactVideoRenderer']) {
      const r = node[key];
      if (r && typeof r === 'object' && typeof r.videoId === 'string') {
        if (!r.upcomingEventData) {
          const isShort = forceShort || rendererIsShort(r);
          addVideo(r.videoId, readRendererTitle(r), isShort);
        }
      }
    }

    if (wantShorts) {
      if (node.reelItemRenderer && typeof node.reelItemRenderer.videoId === 'string') {
        addVideo(node.reelItemRenderer.videoId, readRendererTitle(node.reelItemRenderer), true);
      }
      if (node.shortsLockupViewModel) {
        const vm = node.shortsLockupViewModel;
        const vid = extractShortsLockupVideoId(vm);
        if (vid) {
          addVideo(vid, readRendererTitle(vm), true);
        }
      }
    }

    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') {
        stack.push(value);
      }
    }
  }

  return videos;
}

/**
 * Fallback regex extraction for videoIds if YouTube's ytInitialData layout shifts.
 */
export function extractVideoIdsRegexFallback(html, { mode = 'videos' } = {}) {
  if (!html || typeof html !== 'string') return [];
  const seen = new Set();
  const videos = [];

  const re =
    mode === 'shorts'
      ? /"(?:reelWatchEndpoint|reelItemRenderer)":\{"videoId":"([a-zA-Z0-9_-]{11})"/g
      : /"(?:videoRenderer|gridVideoRenderer|playlistVideoRenderer)":\{"videoId":"([a-zA-Z0-9_-]{11})"/g;

  let match;
  while ((match = re.exec(html)) !== null) {
    const videoId = match[1];
    if (!seen.has(videoId)) {
      seen.add(videoId);
      videos.push({
        videoId,
        title: mode === 'shorts' ? 'YouTube Short' : 'YouTube Video',
        isShort: mode === 'shorts',
      });
    }
  }
  return videos;
}

/**
 * Parse YouTube channel RSS XML (`https://www.youtube.com/feeds/videos.xml?channel_id=UC...`).
 */
export function extractVideosFromRss(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') {
    return { channelTitle: null, videos: [] };
  }

  const authorMatch = xmlText.match(/<author>\s*<name>([\s\S]*?)<\/name>/i);
  const channelTitle = authorMatch ? decodeHtmlEntities(authorMatch[1].trim()) : null;

  const videos = [];
  const seen = new Set();
  const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
  let entryMatch;

  while ((entryMatch = entryRe.exec(xmlText)) !== null) {
    const block = entryMatch[1];
    const idMatch = block.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/);
    if (!idMatch) continue;
    const videoId = idMatch[1];
    if (seen.has(videoId)) continue;
    seen.add(videoId);

    const linkMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
    const isShort = Boolean(linkMatch?.[1]?.includes('/shorts/'));

    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const title = titleMatch
      ? decodeHtmlEntities(titleMatch[1].trim())
      : isShort
        ? 'YouTube Short'
        : 'YouTube Video';
    videos.push({ videoId, title, isShort });
  }

  return { channelTitle, videos };
}

/**
 * Extract the owning channel URL from a YouTube /watch or /shorts HTML page.
 */
export function extractChannelUrlFromWatchHtml(html) {
  if (!html || typeof html !== 'string') return null;

  const handleMatch =
    html.match(/"canonicalBaseUrl":"(\/@[^"]+)"/) ||
    html.match(/href="(https:\/\/www\.youtube\.com\/@[^"]+)"/);
  if (handleMatch) {
    const raw = handleMatch[1].startsWith('http')
      ? handleMatch[1]
      : `https://www.youtube.com${handleMatch[1]}`;
    const normalized = normalizeChannelInput(raw);
    if (!normalized.error) return normalized;
  }

  const idMatch =
    html.match(/"channelId":"(UC[a-zA-Z0-9_-]{20,})"/) ||
    html.match(/"externalChannelId":"(UC[a-zA-Z0-9_-]{20,})"/);
  if (idMatch) {
    return normalizeChannelInput(`https://www.youtube.com/channel/${idMatch[1]}`);
  }

  return null;
}

/**
 * Pick a uniformly random element from a non-empty array.
 */
export function pickRandomItem(items, rng = null) {
  if (!Array.isArray(items) || items.length === 0) return null;
  if (items.length === 1) return items[0];

  let u;
  if (typeof rng === 'function') {
    u = rng();
  } else if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    u = buf[0] / 4294967296;
  } else {
    u = Math.random();
  }

  const idx = Math.min(items.length - 1, Math.floor(u * items.length));
  return items[idx];
}

export function buildWatchUrl(video) {
  if (!video?.videoId) return null;
  return video.isShort
    ? `https://www.youtube.com/shorts/${video.videoId}`
    : `https://www.youtube.com/watch?v=${video.videoId}`;
}
