import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildWatchUrl,
  decodeHtmlEntities,
  extractChannelMetadataFromHtml,
  extractChannelUrlFromWatchHtml,
  extractJsonObjectAfter,
  extractVideoIdsRegexFallback,
  extractVideosFromInitialData,
  extractVideosFromRss,
  normalizeChannelInput,
  parseMultiChannelInput,
  pickRandomItem,
} from '../lib/youtube.js';

test('normalizeChannelInput handles @handles and handle URLs', () => {
  const fromAt = normalizeChannelInput('@3blue1brown');
  assert.equal(fromAt.url, 'https://www.youtube.com/@3blue1brown');
  assert.equal(fromAt.label, '@3blue1brown');
  assert.equal(fromAt.dedupeKey, '@3blue1brown');

  const fromUrl = normalizeChannelInput('https://www.youtube.com/@Fireship/videos?view=0');
  assert.equal(fromUrl.url, 'https://www.youtube.com/@Fireship');
  assert.equal(fromUrl.label, '@Fireship');
  assert.equal(fromUrl.dedupeKey, '@fireship');

  const noScheme = normalizeChannelInput('youtube.com/@Veritasium/streams');
  assert.equal(noScheme.url, 'https://www.youtube.com/@Veritasium');
});

test('normalizeChannelInput handles /channel/, /c/, /user/, and legacy URLs', () => {
  const ch = normalizeChannelInput('https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw/videos');
  assert.equal(ch.url, 'https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw');
  assert.equal(ch.channelId, 'UCYO_jab_esuFRV4b17AJtAw');

  const custom = normalizeChannelInput('https://m.youtube.com/c/MarkRober/featured');
  assert.equal(custom.url, 'https://www.youtube.com/c/MarkRober');

  const user = normalizeChannelInput('https://www.youtube.com/user/Kurzgesagt');
  assert.equal(user.url, 'https://www.youtube.com/user/Kurzgesagt');

  const legacy = normalizeChannelInput('https://www.youtube.com/CGPGrey/videos');
  assert.equal(legacy.url, 'https://www.youtube.com/CGPGrey');
});

test('normalizeChannelInput rejects invalid and non-channel URLs', () => {
  assert.ok(normalizeChannelInput('').error);
  assert.ok(normalizeChannelInput('https://example.com/@test').error);
  assert.ok(normalizeChannelInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ').error);
  assert.ok(normalizeChannelInput('https://www.youtube.com/').error);
  assert.ok(normalizeChannelInput('https://www.youtube.com/results?search_query=cat').error);
});

test('parseMultiChannelInput parses multiple URLs and deduplicates', () => {
  const input = `
    https://www.youtube.com/@Fireship
    @fireship,
    https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw
    https://notyoutube.com/foo
  `;
  const { valid, errors } = parseMultiChannelInput(input);
  assert.equal(valid.length, 2);
  assert.equal(valid[0].url, 'https://www.youtube.com/@Fireship');
  assert.equal(valid[1].url, 'https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw');
  assert.equal(errors.length, 1);
});

test('extractJsonObjectAfter handles nested braces inside strings and escapes', () => {
  const fakeHtml = `
    <html><head></head><body>
    <script>var ytInitialData = {"metadata":{"channelMetadataRenderer":{"title":"Code }; Test \\"Quotes\\"","externalId":"UC1234567890123456789012"}},"contents":[{"videoRenderer":{"videoId":"abcDEF12345","title":{"runs":[{"text":"Hello } World"}]}}}]};</script>
    </body></html>
  `;
  const parsed = extractJsonObjectAfter(fakeHtml);
  assert.ok(parsed);
  assert.equal(parsed.metadata.channelMetadataRenderer.externalId, 'UC1234567890123456789012');

  const meta = extractChannelMetadataFromHtml(fakeHtml, parsed);
  assert.equal(meta.channelId, 'UC1234567890123456789012');
  assert.equal(meta.channelTitle, 'Code }; Test "Quotes"');

  const videos = extractVideosFromInitialData(parsed);
  assert.deepEqual(videos, [
    { videoId: 'abcDEF12345', title: 'Hello } World', isShort: false },
  ]);
});

test('extractVideosFromInitialData filters strictly by mode (videos vs shorts)', () => {
  const data = {
    items: [
      { videoRenderer: { videoId: 'vid00000001', title: { simpleText: 'Playable 1' } } },
      { videoRenderer: { videoId: 'vid00000001', title: { simpleText: 'Duplicate 1' } } },
      {
        videoRenderer: {
          videoId: 'vid00000002',
          title: { simpleText: 'Upcoming Premiere' },
          upcomingEventData: { startTime: '1800000000' },
        },
      },
      { playlistVideoRenderer: { videoId: 'vid00000003', title: { runs: [{ text: 'Playlist Vid' }] } } },
      {
        playlistVideoRenderer: {
          videoId: 'short000000',
          title: { simpleText: 'Short inside playlist' },
          navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/shorts/short000000' } } },
        },
      },
      { reelItemRenderer: { videoId: 'short000001', headline: { simpleText: 'A Short' } } },
      {
        shortsLockupViewModel: {
          entityId: 'shorts-shelf-item-short000002',
          overlayMetadata: { primaryText: { content: 'Lockup Short' } },
        },
      },
    ],
  };

  const regularOnly = extractVideosFromInitialData(data, { mode: 'videos' });
  assert.deepEqual(regularOnly, [
    { videoId: 'vid00000001', title: 'Playable 1', isShort: false },
    { videoId: 'vid00000003', title: 'Playlist Vid', isShort: false },
  ]);

  const shortsOnly = extractVideosFromInitialData(data, { mode: 'shorts' });
  assert.deepEqual(shortsOnly, [
    { videoId: 'short000000', title: 'Short inside playlist', isShort: true },
    { videoId: 'short000001', title: 'A Short', isShort: true },
    { videoId: 'short000002', title: 'Lockup Short', isShort: true },
  ]);

  const uushForced = extractVideosFromInitialData(
    { items: [{ playlistVideoRenderer: { videoId: 'uush0000001', title: { simpleText: 'UUSH Short' } } }] },
    { mode: 'shorts', forceShort: true }
  );
  assert.deepEqual(uushForced, [
    { videoId: 'uush0000001', title: 'UUSH Short', isShort: true },
  ]);

  const withShorts = extractVideosFromInitialData(data, { includeShorts: true });
  assert.equal(withShorts.length, 5);
  assert.equal(buildWatchUrl(shortsOnly[0]), 'https://www.youtube.com/shorts/short000000');
  assert.equal(buildWatchUrl(regularOnly[0]), 'https://www.youtube.com/watch?v=vid00000001');
});

test('extractVideosFromRss parses XML entries, links, and entities', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    <author><name>Tom &amp; Jerry</name></author>
    <entry>
      <yt:videoId>xyz98765432</yt:videoId>
      <title>First &quot;Video&quot;</title>
      <link rel="alternate" href="https://www.youtube.com/watch?v=xyz98765432"/>
    </entry>
    <entry>
      <yt:videoId>uvw12345678</yt:videoId>
      <title>Second Short</title>
      <link rel="alternate" href="https://www.youtube.com/shorts/uvw12345678"/>
    </entry>
  </feed>`;

  const res = extractVideosFromRss(xml);
  assert.equal(res.channelTitle, 'Tom & Jerry');
  assert.deepEqual(res.videos, [
    { videoId: 'xyz98765432', title: 'First "Video"', isShort: false },
    { videoId: 'uvw12345678', title: 'Second Short', isShort: true },
  ]);
});

test('extractVideoIdsRegexFallback supports both videos and shorts modes', () => {
  const html = `"videoRenderer":{"videoId":"aaa111bbb22"},"reelWatchEndpoint":{"videoId":"sss111sss22"},"canonicalBaseUrl":"/@SomeCreator"`;
  assert.deepEqual(extractVideoIdsRegexFallback(html, { mode: 'videos' }), [
    { videoId: 'aaa111bbb22', title: 'YouTube Video', isShort: false },
  ]);
  assert.deepEqual(extractVideoIdsRegexFallback(html, { mode: 'shorts' }), [
    { videoId: 'sss111sss22', title: 'YouTube Short', isShort: true },
  ]);
  const ch = extractChannelUrlFromWatchHtml(html);
  assert.equal(ch.url, 'https://www.youtube.com/@SomeCreator');
});

test('pickRandomItem selects across bounds deterministically with custom rng', () => {
  const list = ['a', 'b', 'c'];
  assert.equal(pickRandomItem(list, () => 0), 'a');
  assert.equal(pickRandomItem(list, () => 0.5), 'b');
  assert.equal(pickRandomItem(list, () => 0.9999), 'c');
  assert.equal(pickRandomItem([], () => 0.5), null);
});

test('decodeHtmlEntities decodes numeric and named entities', () => {
  assert.equal(decodeHtmlEntities('A &amp; B &#39;C&#39; &#x21;'), "A & B 'C' !");
});
