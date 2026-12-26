// Wygląd odznak – wspólny dla lekcji ucznia, strony z linku (/nagrody) i panelu nauczyciela. Zwykły skrypt: window.Awards.
// Odznaka z serwera: { id, title, emoji, image, date, year, topic, note, seen }. Styl: nagrody.css.
(() => {
  const el = (tag, className, ...children) => {
    const node = Object.assign(document.createElement(tag), { className });
    node.append(...children);
    return node;
  };

  // Obrazek nagrody: emoji albo plik z katalogu pokoju. Tytuł jest zawsze obok, więc czytnik ekranu obrazek pomija.
  function picture(award, className = "") {
    const box = el("span", `award-pic ${className}`.trim());
    box.setAttribute("aria-hidden", "true");
    if (award.image) box.append(Object.assign(document.createElement("img"), { src: `api/awards/images/${encodeURIComponent(award.image)}`, alt: "" }));
    else box.textContent = award.emoji ?? "🏅";
    return box;
  }

  // "2026-12-26" -> "26.12.2026"
  const formatDate = iso => iso.split("-").reverse().join(".");
  const yearLabel = year => `${year}/${year + 1}`;
  const meta = award => [formatDate(award.date), award.topic].filter(Boolean).join(" · ");

  // Odznaka z datą, tematem i opisem. extra – np. przycisk „Cofnij” nauczyciela.
  function card(award, ...extra) {
    const text = el("div", "award-text", el("b", "award-title", award.title), el("span", "award-meta", meta(award)));
    if (award.note) text.append(el("p", "award-note", award.note));
    return el("li", "award-card", picture(award), text, ...extra);
  }

  // Bieżący rok szkolny od razu, starsze odznaki pod „Poprzednie lata”. extra(award) – dodatkowe elementy karty.
  function list(awards, currentYear, extra = () => []) {
    const cards = items => el("ul", "award-list", ...items.map(a => card(a, ...extra(a))));
    const box = el("div", "award-years");
    const current = awards.filter(a => a.year >= currentYear);
    const older = awards.filter(a => a.year < currentYear);
    if (current.length) box.append(cards(current));
    else if (older.length) box.append(el("p", "muted", "W tym roku szkolnym nie ma jeszcze nagród."));
    if (older.length) {
      const details = el("details", "award-older", el("summary", "", `Poprzednie lata (${older.length})`));
      for (const year of [...new Set(older.map(a => a.year))])
        details.append(el("h3", "", yearLabel(year)), cards(older.filter(a => a.year === year)));
      box.append(details);
    }
    return box;
  }

  window.Awards = { picture, card, list, meta, formatDate, yearLabel };
})();
