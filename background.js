// Background service worker — orchestrates the full extraction pipeline.
// Phase 1: paginate search results → collect profile URLs
// Phase 2: visit each profile (active minimised window) → deep extract
// Phase 3: download CSV

let state = {
  running: false,
  config: null,
  leads: [],
  profileUrls: [],
};

// ── Message handler ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === 'start' && !state.running) {
    state = { running: true, config: msg.config, leads: [], profileUrls: [] };
    chrome.storage.local.remove('li_saved_leads'); // fresh run
    runPipeline();
  }
  if (msg.action === 'stop') {
    state.running = false;
  }
  if (msg.action === 'ping') {
    sendResponse({ running: state.running });
    return true;
  }
  if (msg.action === 'getSaved') {
    chrome.storage.local.get('li_saved_leads', res => {
      sendResponse({ leads: res.li_saved_leads || [] });
    });
    return true; // keep channel open for async response
  }
  if (msg.action === 'clearSaved') {
    chrome.storage.local.remove('li_saved_leads');
    sendResponse({ ok: true });
  }
  if (msg.action === 'downloadCSV') {
    const dataUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent(msg.csv);
    chrome.downloads.download({ url: dataUrl, filename: msg.filename, saveAs: false });
    sendResponse({ ok: true });
  }
  sendResponse({ ok: true });
});

// ── Utilities ─────────────────────────────────────────────────────────────────

// Persist latest status so the popup can read it on open, then also push live.
function broadcast(payload) {
  const snap = { ...payload, ts: Date.now() };
  chrome.storage.local.set({ li_status: snap });
  chrome.runtime.sendMessage({ type: 'progress', ...snap }).catch(() => {});
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Random delay between min and max milliseconds
function randDelay(minMs, maxMs) {
  return delay(minMs + Math.random() * (maxMs - minMs));
}

function waitForTab(tabId) {
  return new Promise(resolve => {
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// ── Daily limit tracking ──────────────────────────────────────────────────────
async function getTodayCount() {
  const key = `daily_${new Date().toISOString().slice(0, 10)}`;
  const res = await chrome.storage.local.get(key);
  return { key, count: res[key] || 0 };
}

async function incrementDailyCount(n = 1) {
  const { key, count } = await getTodayCount();
  await chrome.storage.local.set({ [key]: count + n });
  return count + n;
}

// ── Open a tab and run a content script ──────────────────────────────────────
// needsActive=true → opens in a separate minimised window so LinkedIn's
// IntersectionObserver fires (required for lazy-loaded About/Experience sections).
async function openTabAndRun(url, scriptFile, extraDelay = 0, needsActive = false) {
  let windowId, tabId;

  if (needsActive) {
    const win = await chrome.windows.create({ url, state: 'minimized', focused: false });
    windowId = win.id;
    tabId    = win.tabs[0].id;
  } else {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
  }

  await waitForTab(tabId);
  if (extraDelay) await delay(extraDelay);

  let result = null;
  try {
    const [{ result: res }] = await chrome.scripting.executeScript({
      target: { tabId },
      files: [scriptFile],
    });
    result = res;
  } catch (e) {
    console.warn('Script inject failed for', url, e.message);
  }

  if (windowId) {
    await chrome.windows.remove(windowId).catch(() => {});
  } else {
    await chrome.tabs.remove(tabId).catch(() => {});
  }
  return result;
}

// ── Click LinkedIn's Next button and wait for SPA navigation to settle ────────
// Using SPA navigation (clicking Next) instead of URL-based navigation
// preserves ALL filter state — including filters like "Actively hiring" and
// connection degree (1st/2nd/3rd+) that LinkedIn stores in JS state, not URL.
async function clickNextPage(tabId) {
  const prevUrl = (await chrome.tabs.get(tabId)).url;

  const [{ result: clicked }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const btn = document.querySelector('button[aria-label="Next"]')
               || document.querySelector('button.artdeco-pagination__button--next');
      if (btn && !btn.disabled) { btn.click(); return true; }
      return false;
    },
  });

  if (!clicked) return false; // no Next button → last page

  // Poll until LinkedIn updates the URL (confirms SPA navigation happened)
  await new Promise(resolve => {
    let attempts = 0;
    const poll = setInterval(async () => {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url !== prevUrl || ++attempts > 50) { clearInterval(poll); resolve(); }
    }, 200);
  });

  await delay(1800 + Math.random() * 1000); // let React finish rendering results
  return true;
}

// ── Extract profiles from the currently displayed search page ─────────────────
async function extractCurrentPage(tabId) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content_search.js'],
    });
    return result || [];
  } catch (e) {
    console.warn('Search extract failed:', e.message);
    return [];
  }
}

// ── Main pipeline ─────────────────────────────────────────────────────────────
async function runPipeline() {
  const { config } = state;

  // ── Check daily limit before starting ────────────────────────────────────
  const { count: startCount } = await getTodayCount();
  if (startCount >= config.dailyLimit) {
    broadcast({ status: 'daily_limit', total: startCount });
    state.running = false;
    return;
  }
  const remainingBudget = config.dailyLimit - startCount;

  // ── Phase 1: paginate using LinkedIn's own Next button ───────────────────
  // This is the only approach that preserves ALL active filters, including
  // ones stored in client-side JS state that never appear in the URL.
  const liTabs = await chrome.tabs.query({ url: '*://www.linkedin.com/search/results/people/*' });
  if (!liTabs.length) {
    broadcast({ error: 'LinkedIn search tab was closed. Reopen it and try again.' });
    state.running = false;
    return;
  }
  const searchTabId = liTabs[0].id;

  let page = 1;
  while (state.running && page <= config.pageLimit) {
    broadcast({ phase: 'search', current: page, total: config.pageLimit, collected: state.profileUrls.length });

    // Page 1 is already open — just let it settle, then extract.
    // Subsequent pages: click Next (SPA nav, all filter state preserved).
    if (page > 1) {
      const navigated = await clickNextPage(searchTabId);
      if (!navigated) break; // reached last page
    } else {
      await delay(1000); // small wait on page 1 to ensure it's fully rendered
    }

    const profiles = await extractCurrentPage(searchTabId);
    if (!profiles.length) break;

    for (const p of profiles) {
      if (!state.profileUrls.find(x => x.profileUrl === p.profileUrl)) {
        state.profileUrls.push(p);
      }
    }

    broadcast({ phase: 'search', current: page, total: config.pageLimit, collected: state.profileUrls.length });
    page++;
    if (page <= config.pageLimit && state.running) await randDelay(1500, 3000);
  }

  if (!state.running) { broadcast({ status: 'stopped', current: state.leads.length }); return; }

  // Respect daily limit — cap how many profiles we visit this session
  const toVisit = state.profileUrls.slice(0, remainingBudget);
  const total   = toVisit.length;

  // ── Phase 2: visit each profile for deep extraction ───────────────────────
  // Delay between profiles = 60s / profilesPerMin, with ±40% random jitter
  const baseDelay = Math.round(60000 / config.profilesPerMin);

  for (let i = 0; i < total; i++) {
    if (!state.running) break;

    const entry = toVisit[i];

    // Show countdown to next profile
    if (i > 0) {
      const waitMs  = baseDelay * (0.6 + Math.random() * 0.8); // ±40% jitter
      const waitSec = Math.round(waitMs / 1000);
      broadcast({ phase: 'profile', current: i, total, name: entry.name, waitSec });
      await delay(waitMs);
    }

    if (!state.running) break;
    broadcast({ phase: 'profile', current: i + 1, total, name: entry.name });

    // Extra random pre-visit pause (0.5–2s) — mimics humans pausing before clicking
    await randDelay(500, 2000);

    // 2.5–4s after page load for full hydration
    const hydrationDelay = 2500 + Math.random() * 1500;
    const deep = await openTabAndRun(entry.profileUrl, 'content_profile.js', hydrationDelay, true);

    const lead = deep
      ? { ...entry, ...deep }
      : { ...entry, about: '', currentTitle: '', currentCompany: '', education: '', skills: '' };

    state.leads.push(lead);
    await incrementDailyCount(1);

    // Persist every lead immediately — survives Chrome crashes / worker restarts
    const saved = await chrome.storage.local.get('li_saved_leads');
    const existing = saved.li_saved_leads || [];
    await chrome.storage.local.set({ li_saved_leads: [...existing, lead] });
  }

  if (!state.running) { broadcast({ status: 'stopped', current: state.leads.length }); return; }

  // ── Phase 3: download CSV ─────────────────────────────────────────────────
  broadcast({ phase: 'csv' });

  const cols    = ['name','headline','location','currentTitle','currentCompany','about','education','skills','profileUrl'];
  const headers = ['Name','Headline','Location','Current Title','Current Company','About','Education','Skills','Profile URL'];

  const csv = [
    headers.join(','),
    ...state.leads.map(lead =>
      cols.map(c => `"${(lead[c] || '').replace(/"/g, '""').replace(/\n/g, ' ')}"`).join(',')
    ),
  ].join('\n');

  const dataUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  await chrome.downloads.download({
    url: dataUrl,
    filename: `linkedin_leads_${state.leads.length}.csv`,
    saveAs: false,
  });

  // Clean up saved leads now that they're safely in the CSV
  await chrome.storage.local.remove('li_saved_leads');

  broadcast({ status: 'done', total: state.leads.length });
  state.running = false;
}
