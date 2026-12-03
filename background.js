import {
  buildWatchUrl,
  extractChannelMetadataFromHtml,
  extractChannelUrlFromWatchHtml,
  extractJsonObjectAfter,
  extractVideoIdsRegexFallback,
  extractVideosFromInitialData,
  extractVideosFromRss,
  normalizeChannelInput,
  pickRandomItem,
} from './lib/youtube.js';
import {
  getChannels,
  getLastPlayed,
  setLastPlayed,
  updateChannelMeta,
} from './lib/storage.js';

const FETCH_TIMEOUT_MS = 12000;

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      credentials: 'include',
      headers: {
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while loading ${url}`);
    }

    const text = await response.text();
    if (response.url && response.url.includes('consent.youtube.com')) {
      throw new Error('YouTube returned a consent gate for this request.');
    }

    return text;
  } finally {
    clearTimeout(timer);
  }
}

function mergeVideos(...lists) {
  const seen = new Set();
  const merged = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const video of list) {
      if (!video?.videoId || seen.has(video.videoId)) continue;
      seen.add(video.videoId);
      merged.push(video);
    }
  }
  return merged;
}

async function fetchPageVideos(url, { mode = 'videos', forceShort = false } = {}) {
  const html = await fetchText(url);
  const initialData = extractJsonObjectAfter(html);
  const meta = extractChannelMetadataFromHtml(html, initialData);
  let videos = extractVideosFromInitialData(initialData, { mode, forceShort });
  if (videos.length === 0) {
    videos = extractVideoIdsRegexFallback(html, { mode });
  }
  return {
    videos,
    channelId: meta.channelId,
    channelTitle: meta.channelTitle,
  };
}

async function fetchModePlaylistVideos(channelId, mode) {
  if (!channelId || !channelId.startsWith('UC')) {
    return [];
  }
  // YouTube system playlists: UULF = regular long-form videos, UUSH = Shorts only.
  const prefix = mode === 'shorts' ? 'UUSH' : 'UULF';
  const playlistId = `${prefix}${channelId.slice(2)}`;
  const html = await fetchText(`https://www.youtube.com/playlist?list=${playlistId}`);
  const initialData = extractJsonObjectAfter(html);
  const forceShort = mode === 'shorts';
  let videos = extractVideosFromInitialData(initialData, { mode, forceShort });
  if (videos.length === 0 && mode === 'videos') {
    videos = extractVideoIdsRegexFallback(html, { mode: 'videos' });
  }
  return videos;
}

async function fetchRssVideos(channelId, mode) {
  if (!channelId || !channelId.startsWith('UC')) {
    return { channelTitle: null, videos: [] };
  }
  const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`);
  const rss = extractVideosFromRss(xml);
  const wantShorts = mode === 'shorts';
  return {
    channelTitle: rss.channelTitle,
    videos: rss.videos.filter((v) => v.isShort === wantShorts),
  };
}

async function fetchVideosForChannel(channel, mode = 'videos') {
  let channelId = channel.channelId || null;
  let channelTitle = channel.title || null;
  const collectedLists = [];
  const errors = [];

  const tabPath = mode === 'shorts' ? '/shorts' : '/videos';
  const primaryPagePromise = fetchPageVideos(`${channel.url}${tabPath}`, { mode });
  const playlistPromise = channelId
    ? fetchModePlaylistVideos(channelId, mode)
    : Promise.resolve(null);

  const [primaryRes, playlistRes] = await Promise.allSettled([primaryPagePromise, playlistPromise]);

  if (primaryRes.status === 'fulfilled') {
    const res = primaryRes.value;
    if (res.channelId) channelId = res.channelId;
    if (res.channelTitle) channelTitle = res.channelTitle;
    collectedLists.push(res.videos);
  } else {
    errors.push(primaryRes.reason?.message || `Failed to load ${tabPath}`);
  }

  if (playlistRes.status === 'fulfilled' && Array.isArray(playlistRes.value)) {
    collectedLists.push(playlistRes.value);
  }

  // If channelId was just discovered and the primary tab returned few items, check the mode-specific playlist.
  let merged = mergeVideos(...collectedLists);
  if (channelId && !channel.channelId && merged.length < 15) {
    try {
      const playlistVideos = await fetchModePlaylistVideos(channelId, mode);
      merged = mergeVideos(merged, playlistVideos);
    } catch {
      // Non-fatal fallback
    }
  }

  // For regular videos mode, fall back to /streams if /videos had nothing.
  if (merged.length === 0 && mode === 'videos') {
    try {
      const streamsRes = await fetchPageVideos(`${channel.url}/streams`, { mode: 'videos' });
      if (!channelId && streamsRes.channelId) channelId = streamsRes.channelId;
      if (!channelTitle && streamsRes.channelTitle) channelTitle = streamsRes.channelTitle;
      merged = mergeVideos(merged, streamsRes.videos);
    } catch {
      // Non-fatal fallback
    }
  }

  // Final fallback: YouTube RSS feed filtered strictly by mode.
  if (merged.length === 0 && channelId) {
    try {
      const rss = await fetchRssVideos(channelId, mode);
      if (!channelTitle && rss.channelTitle) channelTitle = rss.channelTitle;
      merged = mergeVideos(merged, rss.videos);
    } catch (err) {
      errors.push(err?.message || 'Failed to load RSS feed');
    }
  }

  if (channelId || channelTitle) {
    await updateChannelMeta(channel.id, { channelId, title: channelTitle });
  }

  if (merged.length === 0) {
    const emptyLabel = mode === 'shorts' ? 'No Shorts found on this channel.' : 'No regular videos found on this channel.';
    const reason = errors.length > 0 ? errors[0] : emptyLabel;
    throw new Error(`${channelTitle || channel.label}: ${reason}`);
  }

  return {
    videos: merged,
    channelId,
    channelTitle: channelTitle || channel.label,
  };
}

async function navigateCurrentTab(url) {
  let [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  }
  if (tab?.id) {
    await chrome.tabs.update(tab.id, { url });
    return tab.id;
  }
  const created = await chrome.tabs.create({ url });
  return created.id;
}

function shufflePool(items) {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const chosen = pickRandomItem(pool.slice(0, i + 1));
    const j = pool.indexOf(chosen);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

async function handlePlayRandom({ targetChannelId = null, mode = 'videos' } = {}) {
  const normalizedMode = mode === 'shorts' ? 'shorts' : 'videos';
  const channels = await getChannels();
  if (channels.length === 0) {
    return { ok: false, error: 'Add at least one YouTube channel URL first.' };
  }

  let candidateOrder;
  if (targetChannelId) {
    const specific = channels.find((c) => c.id === targetChannelId);
    if (!specific) {
      return { ok: false, error: 'Selected channel was not found.' };
    }
    candidateOrder = [specific];
  } else {
    candidateOrder = shufflePool(channels);
  }

  const lastPlayed = await getLastPlayed();
  const failures = [];

  for (const channel of candidateOrder) {
    try {
      const { videos, channelTitle } = await fetchVideosForChannel(channel, normalizedMode);
      const pool =
        videos.length > 1 && lastPlayed?.videoId
          ? videos.filter((v) => v.videoId !== lastPlayed.videoId)
          : videos;
      const chosenVideo = pickRandomItem(pool);
      const videoUrl = buildWatchUrl(chosenVideo);

      if (!videoUrl) {
        failures.push(`${channel.label}: Could not build video URL.`);
        continue;
      }

      const played = {
        videoId: chosenVideo.videoId,
        videoTitle: chosenVideo.title,
        videoUrl,
        isShort: Boolean(chosenVideo.isShort),
        channelId: channel.id,
        channelTitle,
        channelUrl: channel.url,
        playedAt: Date.now(),
      };

      await setLastPlayed(played);
      await navigateCurrentTab(videoUrl);

      return { ok: true, played };
    } catch (err) {
      failures.push(err?.message || `Failed to load ${channel.label}`);
    }
  }

  const fallbackError =
    normalizedMode === 'shorts'
      ? 'Could not find any Shorts on your saved channels.'
      : 'Could not find any regular videos on your saved channels.';
  return {
    ok: false,
    error: failures[0] || fallbackError,
  };
}

async function handleResolveChannel(channelId) {
  const channels = await getChannels();
  const channel = channels.find((c) => c.id === channelId);
  if (!channel) return { ok: false };

  try {
    const html = await fetchText(channel.url);
    const initialData = extractJsonObjectAfter(html);
    const meta = extractChannelMetadataFromHtml(html, initialData);
    if (meta.channelId || meta.channelTitle) {
      await updateChannelMeta(channel.id, {
        channelId: meta.channelId,
        title: meta.channelTitle,
      });
    }
    return { ok: true, meta };
  } catch {
    return { ok: false };
  }
}

async function handleExtractChannelFromUrl(tabUrl) {
  const direct = normalizeChannelInput(tabUrl);
  if (!direct.error) {
    return { ok: true, channel: direct };
  }

  try {
    const parsed = new URL(tabUrl);
    const isWatch =
      parsed.hostname.includes('youtube.com') &&
      (parsed.pathname.startsWith('/watch') || parsed.pathname.startsWith('/shorts/'));
    if (!isWatch) {
      return { ok: false, error: 'Current tab is not a YouTube channel or video page.' };
    }

    const html = await fetchText(tabUrl);
    const extracted = extractChannelUrlFromWatchHtml(html);
    if (!extracted || extracted.error) {
      return { ok: false, error: 'Could not detect the channel from this YouTube page.' };
    }
    return { ok: true, channel: extracted };
  } catch (err) {
    return { ok: false, error: err?.message || 'Failed to inspect current YouTube tab.' };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  (async () => {
    switch (message.type) {
      case 'PLAY_RANDOM':
        return handlePlayRandom({
          targetChannelId: message.channelId || null,
          mode: message.mode || 'videos',
        });
      case 'RESOLVE_CHANNEL':
        return handleResolveChannel(message.channelId);
      case 'EXTRACT_CHANNEL_FROM_URL':
        return handleExtractChannelFromUrl(message.url);
      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || 'Unexpected error' }));

  return true;
});
