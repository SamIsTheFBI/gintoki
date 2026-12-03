# randomYT

A Chrome extension (Manifest V3) that stores your favorite YouTube channel URLs in browser storage and plays a random video from a random channel in the current tab.

## Load in Chrome

1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select this directory (wherever you cloned this repo).
5. Pin **randomYT** to your Chrome toolbar and click it to add channel URLs and play a random video.

## Supported Channel Inputs

- Handle URLs: `https://www.youtube.com/@3blue1brown` or `@3blue1brown`
- Channel ID URLs: `https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw`
- Custom / Legacy URLs: `https://www.youtube.com/c/...`, `https://www.youtube.com/user/...`
- Multiple URLs pasted at once (separated by spaces, commas, or newlines)
- **+ Add channel from current tab** button when browsing a YouTube channel or video
