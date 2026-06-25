// Injected into LinkedIn profile pages. Simulates human behaviour before
// extracting data: random mouse moves, natural scroll with pauses.

(async function extractProfilePage() {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rand  = (min, max) => min + Math.random() * (max - min);

  // ── 1. Simulate random mouse movements ────────────────────────────────────
  for (let i = 0; i < 6; i++) {
    document.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true,
      clientX: rand(100, window.innerWidth  - 100),
      clientY: rand(100, window.innerHeight - 100),
    }));
    await sleep(rand(80, 250));
  }

  // ── 2. Natural scroll to trigger lazy-loaded sections ─────────────────────
  const main = document.querySelector('main#workspace');
  if (main) {
    let pos = 0;
    const scrollEv = new Event('scroll', { bubbles: true });

    while (pos < main.scrollHeight + 200) {
      // Random scroll increment: 80–350px, like a human flicking a trackpad
      const step = rand(80, 350);
      pos += step;
      main.scrollTop = pos;
      main.dispatchEvent(scrollEv);

      // Random pause between scrolls: fast (80ms) to slow (600ms)
      await sleep(rand(80, 600));

      // Occasional longer pause (1–3s) — human pausing to read
      if (Math.random() < 0.15) await sleep(rand(1000, 3000));
    }

    // Settle at bottom before extracting
    await sleep(rand(600, 1200));
  } else {
    await sleep(1500);
  }

  // ── Helper: find section by H2 heading text ────────────────────────────────
  function getSection(heading) {
    const h2 = Array.from(document.querySelectorAll('h2'))
      .find(h => h.textContent.trim() === heading);
    return h2 ? h2.closest('section') : null;
  }

  // ── Name ───────────────────────────────────────────────────────────────────
  const name = document.title.replace(' | LinkedIn', '').trim();

  // ── Headline + Location from hero section ──────────────────────────────────
  const heroSec = Array.from(document.querySelectorAll('section')).find(s => {
    const h2 = s.querySelector('h2');
    return h2 && h2.textContent.trim() === name;
  });

  let headline = '', location = '';
  if (heroSec) {
    const lines = heroSec.innerText.split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 2 && !l.match(/^(·|1st|2nd|3rd|Follow|Message|Connect|Contact|More|Highlights|Get introduced|Ask your)/));
    for (const line of lines) {
      if (line === name) continue;
      if (!headline && line.length > 5) { headline = line; continue; }
      if (headline && !location && line.match(/\b(United States|New York|San Francisco|Bay Area|Los Angeles|Chicago|Boston|London|India|Australia|Canada|Metropolitan Area|Remote)\b/i)) {
        location = line; break;
      }
    }
  }

  // ── About ──────────────────────────────────────────────────────────────────
  const aboutSec = getSection('About');
  const about = aboutSec
    ? aboutSec.innerText.replace(/^About\s*/, '').replace(/\nTop skills[\s\S]*$/, '').trim()
    : '';

  // ── Experience: current job ────────────────────────────────────────────────
  const expSec = getSection('Experience');
  let currentTitle = '', currentCompany = '';
  if (expSec) {
    const lines = expSec.innerText.split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 1 && !l.match(/^(Experience|Show all|·|Page\s*\d)/));
    currentTitle   = lines[0] || '';
    currentCompany = lines[1]
      ? lines[1].replace(/\s*·\s*(Full-time|Part-time|Contract|Freelance|Self-employed).*/i, '').trim()
      : '';
  }

  // ── Education ──────────────────────────────────────────────────────────────
  const eduSec = getSection('Education');
  let education = '';
  if (eduSec) {
    const lines = eduSec.innerText.split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 2 && !l.match(/^(Education|Show all|Activities|Page\s*\d)/));
    education = lines.slice(0, 3).join(' | ');
  }

  // ── Skills ─────────────────────────────────────────────────────────────────
  const skillsSec = getSection('Skills');
  let skills = '';
  if (skillsSec) {
    const lines = skillsSec.innerText.split('\n').map(l => l.trim());
    const names = [];
    lines.forEach((line, i) => {
      if (line.match(/\d+ endorsements?/i) || line.match(/^Endorsed by/i)) {
        const prev = lines[i - 1];
        if (prev && !prev.match(/^(Skills|Show all|Endorsed|·|At |Founder|Co-founder)/)) {
          names.push(prev);
        }
      }
    });
    skills = names.slice(0, 8).join(', ');
  }

  return {
    name,
    headline:       headline.substring(0, 200),
    location,
    about:          about.substring(0, 600),
    currentTitle,
    currentCompany,
    education,
    skills,
    profileUrl:     window.location.href.split('?')[0],
  };
})();
