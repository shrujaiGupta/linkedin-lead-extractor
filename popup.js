const $ = id => document.getElementById(id);
const today = new Date().toISOString().slice(0, 10);

let detectedSearchUrl = null;

// ── Describe a LinkedIn search URL in human-readable form ─────────────────────
function describeUrl(url) {
  try {
    const u = new URL(url);
    const keyword  = u.searchParams.get('keywords') || '';
    const hasGeo   = u.searchParams.has('geoUrn') || u.searchParams.has('geoUrn[]');
    const hasInd   = u.searchParams.has('industry') || u.searchParams.has('industry[]');
    const hasCon   = u.searchParams.has('network');
    const parts    = [];
    if (keyword)  parts.push(`"${keyword}"`);
    if (hasGeo)   parts.push('location filter');
    if (hasInd)   parts.push('industry filter');
    if (hasCon)   parts.push('connection filter');
    return parts.length ? parts.join(' · ') : 'People search (no keyword)';
  } catch {
    return url;
  }
}

// ── Detect open LinkedIn People Search tab ────────────────────────────────────
function detectLinkedInTab(callback) {
  chrome.tabs.query({ url: '*://www.linkedin.com/search/results/people/*' }, tabs => {
    if (tabs && tabs.length > 0) {
      // Pick the most recently active one if multiple
      const tab = tabs.reduce((a, b) => (b.lastAccessed || 0) > (a.lastAccessed || 0) ? b : a);
      callback(tab.url);
    } else {
      callback(null);
    }
  });
}

// ── Render the search context card ───────────────────────────────────────────
function renderSearchCtx(url) {
  const el  = $('searchCtxValue');
  const dot = document.createElement('span');
  dot.className = 'search-ctx-dot';

  if (url) {
    detectedSearchUrl = url;
    el.className = 'search-ctx-value';
    dot.className = 'search-ctx-dot';
    el.innerHTML = '';
    el.appendChild(dot);
    el.appendChild(document.createTextNode(describeUrl(url)));
    $('startBtn').disabled = false;
  } else {
    detectedSearchUrl = null;
    el.className = 'search-ctx-value none';
    dot.className = 'search-ctx-dot off';
    el.innerHTML = '';
    el.appendChild(dot);
    el.appendChild(document.createTextNode('No LinkedIn People Search tab found. Open LinkedIn, apply your filters, then reopen this popup.'));
    $('startBtn').disabled = true;
  }
}

// ── On popup open ─────────────────────────────────────────────────────────────
chrome.storage.sync.get(['profilesPerMin', 'dailyLimit'], res => {
  if (res.profilesPerMin) $('profilesPerMin').value = res.profilesPerMin;
  if (res.dailyLimit)     $('dailyLimit').value     = res.dailyLimit;
});

chrome.storage.local.get([`daily_${today}`, 'li_status', 'li_saved_leads'], res => {
  const count = res[`daily_${today}`] || 0;
  if (count > 0) $('dailyCounter').textContent = `${count} profiles scraped today`;

  const saved = res.li_saved_leads || [];
  if (saved.length > 0) showSavedBanner(saved.length);

  // Reconnect if a process is already running
  const snap = res.li_status;
  if (snap && snap.status !== 'done' && snap.status !== 'stopped' && snap.status !== 'daily_limit' && !snap.error) {
    chrome.runtime.sendMessage({ action: 'ping' }, reply => {
      if (reply && reply.running) {
        showRunningCard(snap);
        disableStartForm();
      } else {
        chrome.storage.local.remove('li_status');
      }
    });
  }
});

// Detect the LinkedIn tab on every popup open
detectLinkedInTab(renderSearchCtx);

// ── All pages checkbox ────────────────────────────────────────────────────────
$('allPages').addEventListener('change', () => {
  $('pageLimit').disabled = $('allPages').checked;
});

// ── Persist safety settings ───────────────────────────────────────────────────
['profilesPerMin', 'dailyLimit'].forEach(id => {
  $(id).addEventListener('change', () => {
    chrome.storage.sync.set({ [id]: parseInt($(id).value, 10) });
  });
});

// ── Start ─────────────────────────────────────────────────────────────────────
$('startBtn').addEventListener('click', () => {
  if (!detectedSearchUrl) {
    renderSearchCtx(null);
    return;
  }

  const config = {
    searchUrl:      detectedSearchUrl,
    pageLimit:      $('allPages').checked ? 999 : parseInt($('pageLimit').value, 10) || 1,
    profilesPerMin: parseInt($('profilesPerMin').value, 10) || 4,
    dailyLimit:     parseInt($('dailyLimit').value, 10) || 80,
  };

  disableStartForm();
  showRunningCard({ phase: 'search', current: 0, total: config.pageLimit, collected: 0 });
  chrome.runtime.sendMessage({ action: 'start', config });
});

// ── Stop ──────────────────────────────────────────────────────────────────────
function stopProcess() {
  chrome.runtime.sendMessage({ action: 'stop' });
  $('runningStatus').textContent = 'Stopping…';
}
$('stopBtn').addEventListener('click', stopProcess);
$('runningStop').addEventListener('click', stopProcess);

// ── Live progress from background ─────────────────────────────────────────────
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type !== 'progress') return;
  applyProgress(msg);
});

function applyProgress(msg) {
  const { phase, status, error } = msg;

  if (error) {
    hideRunningCard();
    enableStartForm();
    showToast('Error: ' + error, 'error');
    return;
  }

  if (status === 'done') {
    hideRunningCard();
    enableStartForm();
    showToast(`Done — ${msg.total} leads downloaded as CSV ✓`, 'success');
    chrome.storage.local.get(`daily_${today}`, res => {
      $('dailyCounter').textContent = `${res[`daily_${today}`] || 0} profiles scraped today`;
    });
    return;
  }

  if (status === 'stopped') {
    hideRunningCard();
    enableStartForm();
    showToast(`Stopped. ${msg.current || 0} leads collected.`);
    return;
  }

  if (status === 'daily_limit') {
    hideRunningCard();
    enableStartForm();
    showToast(`Daily limit reached (${msg.total}). Come back tomorrow!`, 'error');
    return;
  }

  showRunningCard(msg);
}

// ── Running card ──────────────────────────────────────────────────────────────
function showRunningCard(msg) {
  $('runningCard').classList.add('visible');
  const { phase, current, total, collected, name, waitSec } = msg;

  if (phase === 'search') {
    $('runningStatus').textContent = `Collecting profiles — page ${current} of ${total === 999 ? '?' : total}`;
    $('runningDetail').textContent = `${collected || 0} profiles found so far`;
    setRunningBar(total === 999 ? 15 : Math.round((current / (total || 1)) * 40));
  } else if (phase === 'profile') {
    $('runningStatus').textContent = `Visiting profiles — ${current} / ${total}`;
    $('runningDetail').textContent = (name ? `Now: ${name}` : '') + (waitSec ? `  ·  next in ${waitSec}s` : '');
    setRunningBar(40 + Math.round(((current - 1) / (total || 1)) * 55));
  } else if (phase === 'csv') {
    $('runningStatus').textContent = 'Generating CSV download…';
    $('runningDetail').textContent = '';
    setRunningBar(98);
  }
}

function hideRunningCard()      { $('runningCard').classList.remove('visible'); }
function setRunningBar(pct)     { $('runningBar').style.width = pct + '%'; }
function disableStartForm()     { $('startBtn').disabled = true;  $('stopBtn').disabled = false; }
function enableStartForm()      { $('startBtn').disabled = !detectedSearchUrl; $('stopBtn').disabled = true; }

// ── Saved leads banner ────────────────────────────────────────────────────────
function showSavedBanner(count) {
  $('savedCount').textContent = `⚠️ ${count} leads saved from a previous run.`;
  $('savedBanner').style.display = 'block';
}

$('exportSavedBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'getSaved' }, ({ leads }) => {
    if (!leads || !leads.length) return;
    downloadCSV(leads, `linkedin_leads_partial_${leads.length}.csv`);
  });
});

$('clearSavedBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'clearSaved' });
  $('savedBanner').style.display = 'none';
});

function downloadCSV(leads, filename) {
  const cols    = ['name','headline','location','currentTitle','currentCompany','about','education','skills','profileUrl'];
  const headers = ['Name','Headline','Location','Current Title','Current Company','About','Education','Skills','Profile URL'];
  const csv = [
    headers.join(','),
    ...leads.map(lead =>
      cols.map(c => `"${(lead[c] || '').replace(/"/g, '""').replace(/\n/g, ' ')}"`).join(',')
    ),
  ].join('\n');
  chrome.runtime.sendMessage({ action: 'downloadCSV', csv, filename });
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(text, type) {
  $('progress').classList.add('visible');
  $('barWrap').classList.add('visible');
  const line = $('statusLine');
  line.textContent = text;
  line.className = 'progress-line status' + (type ? ' ' + type : '');
  $('detailLine').textContent = '';
  $('bar').style.width = (type === 'success' ? '100' : '0') + '%';
}
