import { parseMultiChannelInput } from './lib/youtube.js';
import {
  addChannels,
  clearChannels,
  getChannels,
  getLastPlayed,
  removeChannel,
} from './lib/storage.js';

const playVideoBtn = document.getElementById('play-video-btn');
const playVideoLabel = document.getElementById('play-video-label');
const playShortBtn = document.getElementById('play-short-btn');
const playShortLabel = document.getElementById('play-short-label');
const statusBanner = document.getElementById('status-banner');
const lastPlayedBox = document.getElementById('last-played');
const lastPlayedBadge = document.getElementById('last-played-badge');
const lastPlayedTitle = document.getElementById('last-played-title');
const lastPlayedChannel = document.getElementById('last-played-channel');
const channelCount = document.getElementById('channel-count');
const addForm = document.getElementById('add-form');
const channelInput = document.getElementById('channel-input');
const addBtn = document.getElementById('add-btn');
const addCurrentTabBtn = document.getElementById('add-current-tab-btn');
const clearAllBtn = document.getElementById('clear-all-btn');
const emptyState = document.getElementById('empty-state');
const channelList = document.getElementById('channel-list');

let isPlaying = false;
let clearConfirmTimer = null;
let clearConfirmArmed = false;
let activeTabUrl = null;

function setStatus(message, type = 'info') {
  if (!message) {
    statusBanner.textContent = '';
    statusBanner.className = 'status-banner hidden';
    return;
  }
  statusBanner.textContent = message;
  statusBanner.className = `status-banner ${type}`;
}

function setLoading(loading, mode = 'videos', label = 'Picking…') {
  isPlaying = loading;
  playVideoBtn.classList.toggle('loading', loading && mode === 'videos');
  playShortBtn.classList.toggle('loading', loading && mode === 'shorts');
  playVideoLabel.textContent = loading && mode === 'videos' ? label : 'Random Video';
  playShortLabel.textContent = loading && mode === 'shorts' ? label : 'Random Short';
  updatePlayButtonState();
}

function updatePlayButtonState() {
  const hasChannels = channelList.children.length > 0;
  playVideoBtn.disabled = isPlaying || !hasChannels;
  playShortBtn.disabled = isPlaying || !hasChannels;
}

function renderLastPlayed(lastPlayed) {
  if (!lastPlayed?.videoTitle) {
    lastPlayedBox.classList.add('hidden');
    return;
  }
  const isShort = Boolean(lastPlayed.isShort);
  lastPlayedBadge.textContent = isShort ? 'Short' : 'Video';
  lastPlayedBadge.classList.toggle('is-short', isShort);
  lastPlayedTitle.textContent = lastPlayed.videoTitle;
  lastPlayedChannel.textContent = lastPlayed.channelTitle || lastPlayed.channelUrl || '';
  lastPlayedBox.classList.remove('hidden');
}

function createPlayIconSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'currentColor');
  const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  polygon.setAttribute('points', '6 4 20 12 6 20 6 4');
  svg.appendChild(polygon);
  return svg;
}

function createShortIconSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M13 2L4 14h7l-1 8 9-12h-7l1-8z');
  svg.appendChild(path);
  return svg;
}

function createRemoveIconSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');

  const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l1.setAttribute('x1', '18');
  l1.setAttribute('y1', '6');
  l1.setAttribute('x2', '6');
  l1.setAttribute('y2', '18');

  const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  l2.setAttribute('x1', '6');
  l2.setAttribute('y1', '6');
  l2.setAttribute('x2', '18');
  l2.setAttribute('y2', '18');

  svg.append(l1, l2);
  return svg;
}

function renderChannels(channels) {
  const count = channels.length;
  channelCount.textContent = count === 1 ? '1 channel' : `${count} channels`;

  emptyState.classList.toggle('hidden', count > 0);
  clearAllBtn.classList.toggle('hidden', count === 0);

  channelList.textContent = '';

  for (const ch of channels) {
    const li = document.createElement('li');
    li.className = 'channel-item';

    const meta = document.createElement('div');
    meta.className = 'channel-meta';

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = ch.title || ch.label;

    const urlEl = document.createElement('div');
    urlEl.className = 'channel-url';
    urlEl.textContent = ch.url.replace(/^https:\/\/www\.youtube\.com\//, 'youtube.com/');
    urlEl.title = ch.url;

    meta.append(nameEl, urlEl);

    const actions = document.createElement('div');
    actions.className = 'channel-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'icon-btn play-one';
    playBtn.title = `Play random video from ${ch.title || ch.label}`;
    playBtn.setAttribute('aria-label', `Play random video from ${ch.title || ch.label}`);
    playBtn.appendChild(createPlayIconSvg());
    playBtn.addEventListener('click', () => triggerPlayRandom(ch.id, 'videos'));

    const playShortOneBtn = document.createElement('button');
    playShortOneBtn.type = 'button';
    playShortOneBtn.className = 'icon-btn play-short';
    playShortOneBtn.title = `Play random Short from ${ch.title || ch.label}`;
    playShortOneBtn.setAttribute('aria-label', `Play random Short from ${ch.title || ch.label}`);
    playShortOneBtn.appendChild(createShortIconSvg());
    playShortOneBtn.addEventListener('click', () => triggerPlayRandom(ch.id, 'shorts'));

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'icon-btn remove-one';
    removeBtn.title = `Remove ${ch.title || ch.label}`;
    removeBtn.setAttribute('aria-label', `Remove ${ch.title || ch.label}`);
    removeBtn.appendChild(createRemoveIconSvg());
    removeBtn.addEventListener('click', async () => {
      const updated = await removeChannel(ch.id);
      renderChannels(updated);
      setStatus('');
    });

    actions.append(playBtn, playShortOneBtn, removeBtn);
    li.append(meta, actions);
    channelList.appendChild(li);
  }

  updatePlayButtonState();
}

async function triggerPlayRandom(targetChannelId = null, mode = 'videos') {
  if (isPlaying) return;
  const normalizedMode = mode === 'shorts' ? 'shorts' : 'videos';
  setStatus('');
  setLoading(true, normalizedMode, 'Picking…');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'PLAY_RANDOM',
      channelId: targetChannelId,
      mode: normalizedMode,
    });

    if (!response?.ok) {
      setStatus(
        response?.error ||
          (normalizedMode === 'shorts' ? 'Could not play a random Short.' : 'Could not play a random video.'),
        'error'
      );
      return;
    }

    const played = response.played;
    renderLastPlayed(played);
    setStatus(`Playing "${played.videoTitle}" from ${played.channelTitle}`, 'success');
  } catch (err) {
    setStatus(err?.message || 'Failed to communicate with extension worker.', 'error');
  } finally {
    setLoading(false, normalizedMode);
  }
}

async function handleAddText(rawText) {
  const { valid, errors } = parseMultiChannelInput(rawText);

  if (valid.length === 0) {
    setStatus(errors[0] || 'Please enter a valid YouTube channel URL.', 'error');
    return false;
  }

  const { added, skipped, channels } = await addChannels(valid);
  renderChannels(channels);

  for (const ch of added) {
    chrome.runtime.sendMessage({ type: 'RESOLVE_CHANNEL', channelId: ch.id }).catch(() => {});
  }

  if (added.length > 0 && errors.length === 0) {
    const msg =
      added.length === 1
        ? `Added ${added[0].label}.`
        : `Added ${added.length} channels.${skipped.length ? ` (${skipped.length} duplicate skipped)` : ''}`;
    setStatus(msg, 'success');
    return true;
  }

  if (added.length === 0 && skipped.length > 0 && errors.length === 0) {
    setStatus(
      skipped.length === 1 ? 'That channel is already in your list.' : 'All entered channels are already saved.',
      'info'
    );
    return true;
  }

  if (added.length > 0 && errors.length > 0) {
    setStatus(`Added ${added.length} channel(s), skipped invalid input: ${errors[0]}`, 'info');
    return true;
  }

  setStatus(errors[0], 'error');
  return false;
}

addForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  addBtn.disabled = true;
  try {
    const ok = await handleAddText(channelInput.value);
    if (ok) {
      channelInput.value = '';
    }
  } finally {
    addBtn.disabled = false;
    channelInput.focus();
  }
});

playVideoBtn.addEventListener('click', () => triggerPlayRandom(null, 'videos'));
playShortBtn.addEventListener('click', () => triggerPlayRandom(null, 'shorts'));

clearAllBtn.addEventListener('click', async () => {
  if (!clearConfirmArmed) {
    clearConfirmArmed = true;
    clearAllBtn.textContent = 'Click again to confirm';
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = setTimeout(() => {
      clearConfirmArmed = false;
      clearAllBtn.textContent = 'Clear all';
    }, 3000);
    return;
  }

  clearTimeout(clearConfirmTimer);
  clearConfirmArmed = false;
  clearAllBtn.textContent = 'Clear all';
  const updated = await clearChannels();
  renderChannels(updated);
  setStatus('Cleared all saved channels.', 'info');
});

addCurrentTabBtn.addEventListener('click', async () => {
  if (!activeTabUrl) return;
  addCurrentTabBtn.disabled = true;
  const prevText = addCurrentTabBtn.textContent;
  addCurrentTabBtn.textContent = 'Detecting channel…';

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'EXTRACT_CHANNEL_FROM_URL',
      url: activeTabUrl,
    });

    if (!res?.ok || !res.channel) {
      setStatus(res?.error || 'Could not detect a YouTube channel from this tab.', 'error');
      return;
    }

    const { added, skipped, channels } = await addChannels([res.channel]);
    renderChannels(channels);

    if (added.length > 0) {
      chrome.runtime.sendMessage({ type: 'RESOLVE_CHANNEL', channelId: added[0].id }).catch(() => {});
      setStatus(`Added ${added[0].label} from current tab.`, 'success');
    } else if (skipped.length > 0) {
      setStatus('That channel is already in your list.', 'info');
    }
  } catch (err) {
    setStatus(err?.message || 'Failed to read current tab.', 'error');
  } finally {
    addCurrentTabBtn.disabled = false;
    addCurrentTabBtn.textContent = prevText;
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.channels) {
    renderChannels(changes.channels.newValue || []);
  }
  if (changes.lastPlayed) {
    renderLastPlayed(changes.lastPlayed.newValue || null);
  }
});

async function init() {
  const [channels, lastPlayed, tabs] = await Promise.all([
    getChannels(),
    getLastPlayed(),
    chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []),
  ]);

  renderChannels(channels);
  renderLastPlayed(lastPlayed);

  const tabUrl = tabs?.[0]?.url || '';
  try {
    const parsed = new URL(tabUrl);
    if (parsed.hostname.includes('youtube.com') && parsed.pathname !== '/') {
      activeTabUrl = tabUrl;
      addCurrentTabBtn.classList.remove('hidden');
    }
  } catch {
    // Not an inspectable URL
  }
}

init();
