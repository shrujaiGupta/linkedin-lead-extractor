# LinkedIn Lead Extractor — Chrome Extension

Extract LinkedIn People Search results into a CSV in one click. No code, no login tokens, no setup beyond a 2-minute install.

Extracts per profile: **Name · Headline · Location · Current Title · Current Company · About · Education · Skills · Profile URL**

---

## Install for teammates

### Step 1 — Clone the repo

```bash
git clone https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git
```

That's all. No `npm install`, no build step — the extension is plain JavaScript and works straight from the folder.

---

### Step 2 — Load into Chrome (takes 2 minutes)

> **Do this once. The extension stays installed permanently.**

1. Open Chrome and type this in the address bar:
   ```
   chrome://extensions
   ```

2. Turn on **Developer mode** — toggle in the top-right corner

3. Click **Load unpacked**

4. Select the `chrome-extension` folder inside the cloned repo

5. Done — the icon appears in your Chrome toolbar

   > Don't see it? Click the puzzle piece 🧩 in the toolbar → pin **LinkedIn Lead Extractor**

---

### Step 3 — Use it

1. Log into LinkedIn in Chrome (your normal account)

2. Go to **[People Search](https://www.linkedin.com/search/results/people/)**

3. Apply all your filters:
   - Search keyword (e.g. `Founder`)
   - Location (e.g. Netherlands)
   - Industry (e.g. Software Development)
   - Connection degree (1st / 2nd / 3rd+)
   - "Actively hiring", "Open to work" — anything you want

4. Click the **LinkedIn Lead Extractor** icon in the toolbar

5. The popup detects your search automatically and shows it:
   ```
   ● "Founder" · location filter · industry filter
   ```

6. Set **Pages to scrape** (1 page ≈ 10 profiles)

7. Click **▶ Start Extraction**

The extension clicks through each page on its own — you'll see it happening in your tab. When it's done, a CSV file downloads automatically to your Downloads folder.

---

## What happens during extraction

```
Phase 1 — Search pages
  Extension navigates your LinkedIn tab page by page
  Collects all profile URLs (10 per page)
  Your filters are fully preserved — it uses your tab, not a fresh one

Phase 2 — Profile visits
  Opens each profile in a tiny minimised window
  Scrolls naturally, simulates mouse movement
  Extracts About, Experience, Education, Skills
  Saves each profile immediately (crash-safe)

Phase 3 — CSV download
  Writes all leads to a CSV
  Downloads to your Downloads folder automatically
```

---

## Settings

| Setting | Default | Notes |
|---|---|---|
| Pages to scrape | 1 | 1 page = ~10 profiles |
| All pages | off | Scrapes until LinkedIn runs out of results |
| Profiles / minute | 4 | ~15s between profiles + random delay. Keep at 4–6. |
| Daily limit | 80 | Auto-stops after this many profiles in one day |

---

## If Chrome crashes mid-run

Your leads are safe. Every profile is saved to Chrome storage the moment it's extracted.

When you reopen Chrome, open the extension popup — a yellow banner will appear:

```
⚠️ 34 leads saved from a previous run.   [Download partial CSV]   [Clear]
```

Click **Download partial CSV** to get whatever was collected before the crash.

---

## Common questions

**The popup shows "No LinkedIn People Search tab found"**
You need to open LinkedIn and run a search first, *then* open the popup. The extension reads from your open tab.

**I'm getting different people than what I see on LinkedIn**
This was a known issue with earlier versions that opened new background tabs (losing filter state). The current version navigates *your existing tab* by clicking LinkedIn's own Next button — all filters are preserved including ones not in the URL.

**How many profiles can I scrape per day?**
The default daily limit is 80. You can raise it in Safety Settings up to 200. LinkedIn's risk detection is based on speed (how fast you visit profiles), not the total number — the default 4 profiles/min is safe for daily use.

**Can I run multiple sessions in a day?**
Yes. The daily counter persists across sessions. If you scrape 40 in the morning and come back in the evening, it picks up from 40 and stops at 80 (or your limit).

**The CSV has empty About / Company fields**
LinkedIn lazy-loads these sections. The extension waits 2–4 seconds after each profile loads and scrolls through the page to trigger the lazy load. If fields are still empty, the profile may not have that information filled in.

---

## Important — keep the LinkedIn tab open

During **Phase 1** (collecting profiles from search pages), keep your LinkedIn search tab open. The extension is actively using it to navigate between pages.

Once it switches to **Phase 2** (visiting individual profiles), the search tab is no longer needed and you can use it normally.

---

## Project structure (for developers)

```
chrome-extension/
├── manifest.json         Permissions and metadata
├── popup.html            Extension popup UI
├── popup.js              Detects LinkedIn tab, sends config to background
├── background.js         Full pipeline: search pages → profiles → CSV download
├── content_search.js     Runs on search pages — extracts profile cards
├── content_profile.js    Runs on profile pages — scrolls + deep extraction
└── icons/                16px, 48px, 128px icons
```

### How the pipeline works (for those who want to modify it)

**`background.js`** is the brain. When you click Start it runs three phases:

1. **Search phase** — queries `chrome.tabs` to find your LinkedIn search tab, then loops: run `content_search.js` on the current page → click LinkedIn's own "Next" button → repeat. Uses LinkedIn's SPA navigation so all filters survive page changes.

2. **Profile phase** — for each collected profile URL, opens it in a separate minimised Chrome window (required so LinkedIn's lazy-loading fires), waits for content to load, runs `content_profile.js`, saves the lead to `chrome.storage.local`, closes the window. Respects the profiles/min rate with ±40% random jitter.

3. **CSV phase** — assembles all leads into CSV format, triggers download via `chrome.downloads.download()` with a `data:text/csv` URL (bypasses LinkedIn's Content Security Policy which would block a normal download).

**Why a minimised window for profiles?**
LinkedIn uses `IntersectionObserver` to lazy-load sections (About, Experience, etc.). Background tabs are never "visible" so observers never fire and sections stay empty. A minimised *window* makes the tab the active tab of that window, so observers fire and all sections load.
