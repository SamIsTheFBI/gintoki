const CHANNELS_KEY = 'channels';
const LAST_PLAYED_KEY = 'lastPlayed';

export async function getChannels() {
  const data = await chrome.storage.local.get({ [CHANNELS_KEY]: [] });
  return Array.isArray(data[CHANNELS_KEY]) ? data[CHANNELS_KEY] : [];
}

export async function saveChannels(channels) {
  await chrome.storage.local.set({ [CHANNELS_KEY]: channels });
  return channels;
}

export async function addChannels(normalizedList) {
  const existing = await getChannels();
  const existingKeys = new Set(existing.map((c) => c.dedupeKey || c.url.toLowerCase()));
  const existingIds = new Set(existing.map((c) => c.channelId).filter(Boolean));

  const added = [];
  const skipped = [];

  for (const item of normalizedList) {
    const key = item.dedupeKey || item.url.toLowerCase();
    if (existingKeys.has(key) || (item.channelId && existingIds.has(item.channelId))) {
      skipped.push(item);
      continue;
    }

    const record = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      url: item.url,
      label: item.label,
      dedupeKey: key,
      channelId: item.channelId || null,
      title: item.title || null,
      addedAt: Date.now(),
    };

    existing.push(record);
    existingKeys.add(key);
    if (record.channelId) {
      existingIds.add(record.channelId);
    }
    added.push(record);
  }

  if (added.length > 0) {
    await saveChannels(existing);
  }

  return { added, skipped, channels: existing };
}

export async function updateChannelMeta(id, patch) {
  const channels = await getChannels();
  let changed = false;

  const updated = channels.map((ch) => {
    if (ch.id !== id) return ch;
    const next = { ...ch };
    if (patch.channelId && patch.channelId !== ch.channelId) {
      next.channelId = patch.channelId;
      changed = true;
    }
    if (patch.title && patch.title !== ch.title) {
      next.title = patch.title;
      changed = true;
    }
    return next;
  });

  if (changed) {
    await saveChannels(updated);
  }

  return updated;
}

export async function removeChannel(id) {
  const channels = await getChannels();
  const filtered = channels.filter((c) => c.id !== id);
  await saveChannels(filtered);
  return filtered;
}

export async function clearChannels() {
  await saveChannels([]);
  return [];
}

export async function getLastPlayed() {
  const data = await chrome.storage.local.get({ [LAST_PLAYED_KEY]: null });
  return data[LAST_PLAYED_KEY] || null;
}

export async function setLastPlayed(entry) {
  await chrome.storage.local.set({ [LAST_PLAYED_KEY]: entry });
  return entry;
}
