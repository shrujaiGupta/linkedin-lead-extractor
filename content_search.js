// Injected into LinkedIn search results pages.
// Returns array of {name, profileUrl, headline, location} from the current page.
// Uses confirmed selectors from live DOM research (no hashed class names).

(function extractSearchPage() {
  const firstLink = document.querySelector('a[href*="/in/"]');
  if (!firstLink) return [];

  // Container is 4 parent levels above the first /in/ link
  const container = firstLink.parentElement.parentElement.parentElement.parentElement;
  const cards = Array.from(container.children);

  return cards.map(card => {
    const ps = Array.from(card.querySelectorAll('p'))
      .map(p => p.textContent.replace(/\s+/g, ' ').trim());

    const anchor = card.querySelector('a[href*="/in/"]');
    const profileUrl = anchor ? anchor.href.split('?')[0] : '';

    // p[0] = name + connection badge, p[1] = headline, p[2] = location
    const name = (ps[0] || '').replace(/\s*·\s*(1st|2nd|3rd\+?)\s*$/, '').trim();
    const headline = ps[1] || '';
    const location = ps[2] || '';

    return { name, profileUrl, headline, location };
  }).filter(r => r.name && r.profileUrl);
})();
