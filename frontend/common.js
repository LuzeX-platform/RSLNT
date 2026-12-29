// Gedeeld door alle pagina's: de balk, de tabbalk, sessie, de offline-wachtrij en kleine
// hulpfuncties. Geen inline <script> in de HTML: de CSP (zie backend/src/app.ts) staat alleen
// scripts van 'self' toe — zelfde afspraak als in ACCRD en CMMNTY.

function escapeHtml(waarde) {
  const div = document.createElement("div");
  div.textContent = waarde ?? "";
  return div.innerHTML;
}

// ---------- Getallen en datums, Nederlandse notatie ----------

/** 22.5 → "22,5". Hele getallen zonder decimalen. */
function getal(waarde, decimalen = 2) {
  if (waarde === null || waarde === undefined || Number.isNaN(waarde)) return "–";
  return Number(waarde).toLocaleString("nl-NL", { maximumFractionDigits: decimalen });
}

function kg(waarde, decimalen = 2) {
  return `${getal(waarde, decimalen)} kg`;
}

/** "22,5" of "22.5" → 22.5; leeg of onzin → null. */
function leesGetal(tekst) {
  const schoon = String(tekst ?? "").trim().replace(",", ".");
  if (schoon === "") return null;
  const waarde = Number(schoon);
  return Number.isFinite(waarde) ? waarde : null;
}

function datumKort(iso) {
  return new Date(iso).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
}

/** "2026-10-05" (kalenderdag) → "ma 5 okt". */
function dagKort(dag) {
  return new Date(`${dag}T12:00:00`).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" });
}

function queryParam(naam) {
  return new URLSearchParams(location.search).get(naam);
}

// ---------- API ----------

/** fetch met JSON heen en terug. Gooit een Error met .status en .data bij een foutstatus;
 *  zonder verbinding een Error zonder .status. */
async function api(pad, { methode = "GET", body, achtergrond = false } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  // Een verzoek van een timer telt niet als activiteit: de server verlengt dan de sessie niet
  // (zie verlengSessie in backend/src/plugins/requireAuth.ts).
  if (achtergrond) headers["X-Rslnt-Achtergrond"] = "1";
  const response = await fetch(pad, {
    method: methode,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!achtergrond) sessieVerlengdOp = Date.now();
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !pad.startsWith("/api/auth/")) naarInloggen();
  if (response.status === 402 && data.errorCode === "PRO_VEREIST" && location.pathname !== "/pro.html") {
    window.location.href = "/pro.html";
  }
  if (!response.ok) {
    const fout = new Error(data.bericht || data.errorCode || `Fout ${response.status}`);
    fout.status = response.status;
    fout.data = data;
    throw fout;
  }
  return data;
}

const FOUTTEKSTEN = {
  ONJUISTE_INLOGGEGEVENS: "E-mailadres of wachtwoord klopt niet.",
  HUIDIG_WACHTWOORD_ONJUIST: "Je huidige wachtwoord klopt niet.",
  TE_VEEL_VERZOEKEN: "Even rustig aan — probeer het zo opnieuw.",
  NIET_INGELOGD: "Je bent niet (meer) ingelogd.",
  OEFENING_BESTAAT_AL: "Er is al een oefening met deze naam.",
  SCHEMA_LEEG: "Dit schema heeft nog geen oefeningen.",
  ONGELDIGE_DATUM: "Die datum klopt niet.",
  GEEN_ALTERNATIEF: "Die oefening staat niet bij de alternatieven.",
  AL_SETS_GELOGD: "Je hebt al sets gelogd voor deze oefening. Wis die eerst om te wisselen.",
  AL_IN_TRAINING: "Die oefening zit al in deze training.",
  ONGELDIG_PROGRAMMA: "Het programmabestand klopt niet.",
  EMAIL_NIET_BEVESTIGD: "Je e-mailadres is nog niet bevestigd. Klik op de link in de mail die we je stuurden.",
  TOKEN_ONGELDIG: "Deze link is ongeldig, verlopen of al gebruikt.",
  ADMIN_NIET_VERWIJDERBAAR: "Het eigenaarsaccount kan niet verwijderd worden.",
  PRO_VEREIST: "Dit onderdeel is voor Pro-leden.",
  GEEN_TECHNIEK: "Deze oefening heeft die techniek niet in je schema.",
  TE_VEEL_LINKS: "Je hebt al 10 actieve links. Trek er eerst een in.",
  LINK_ONGELDIG: "Deze link is verlopen, ingetrokken of klopt niet.",
  GEEN_PROGRAMMA: "Je hebt nog geen actief programma.",
  ABONNEMENT_NIET_BESCHIKBAAR: "Betalen is op dit moment niet beschikbaar. Probeer het later opnieuw.",
  GEEN_ABONNEMENT: "Je hebt nog geen abonnement om te beheren.",
  NIET_ACTIEF: "Dit KvK-nummer is niet gekoppeld aan een actief, betalend ACCRD-account.",
  KRUISPRODUCT_NIET_BESCHIKBAAR: "Kon dit kvk-nummer nu niet controleren. Probeer het later opnieuw.",
};

/** Waar je pijn hebt; zelfde lijst als backend/src/pijn.ts. */
const PIJN_PLEKKEN = {
  knie: "Knie",
  schouder: "Schouder",
  elleboog: "Elleboog",
  pols: "Pols",
  onderrug: "Onderrug",
  heup: "Heup",
  enkel: "Enkel",
  anders: "Anders",
};

// ---------- Pro ----------
// Wat Pro is, op één plek: de Pro-pagina en de Pro-plekken in de app gebruiken dezelfde teksten.
// Elk onderdeel staat ook op de Wetenschap-pagina (anker).

const PRO_ONDERDELEN = [
  { sleutel: "wens", nieuw: true, titel: "Schema op maat in je eigen woorden", tekst: "Typ of spreek in wat je wilt, ook als het niet in de knoppen past. Claude zet het om naar de keuzes van Schema op maat; jij kijkt ze na voordat er een schema komt.", pad: "/personaliseren.html", anker: "wens" },
  { sleutel: "krachttrend", titel: "Krachttrend en voorspelling", tekst: "Hoeveel sterker je per week wordt, waar je over 4 en 8 weken staat als het zo doorgaat, je records per aantal reps en richtgewichten voor 3 tot 15 reps.", pad: "/voortgang.html#pro-kracht", anker: "krachttrend" },
  { sleutel: "volume", titel: "Volume per spiergroep in zones", tekst: "Je sets per spiergroep over 8 weken, met per spier of je in de zone zit waar het meeste groeit, en of het op- of afloopt.", pad: "/voortgang.html#pro-volume", anker: "volume-zones" },
  { sleutel: "niveau", titel: "Je krachtniveau", tekst: "Squat, bankdrukken, deadlift en overhead press naast je lichaamsgewicht: van beginner tot elite, en wat je nodig hebt voor het volgende niveau.", pad: "/voortgang.html#pro-kracht", anker: "krachtniveau" },
  { sleutel: "bijsturen", titel: "Bijsturen per set", tekst: "Ging je set makkelijker of zwaarder dan je doel-RIR? Dan zegt RSLNT meteen wat je volgende set moet zijn. Nooit meer dan één stap omhoog.", pad: "/", anker: "autoregulatie" },
  { sleutel: "blokken", titel: "Periodisering in blokken", tekst: "Een plan van 7 of 9 weken: opbouw, volume of intensivering, een piek en een deload. Je sets, reps en RIR schuiven per blok mee.", pad: "/blokken.html", anker: "periodisering" },
  { sleutel: "advies", titel: "Advies voor vandaag en een lichte dag", tekst: "Uit je herstelcheck, oefeningen die vastlopen, pijn en je laatste deload: gewoon trainen, een lichte dag (één set minder) of een deloadweek.", pad: "/", anker: "slim-herstel" },
  { sleutel: "regels", titel: "Eigen progressieregel per oefening", tekst: "Dubbele progressie, lineair, op gevoel (RIR) of vast. De pijnregel en max. één stap omhoog blijven altijd.", pad: "/schema.html", anker: "progressieregels" },
  { sleutel: "technieken", titel: "Dropsets, myo-reps en rest-pause", tekst: "Na je laatste set, met een voorstel voor het gewicht. Ze tellen half mee in je volume en niet voor je progressie.", pad: "/schema.html", anker: "technieken" },
  { sleutel: "hybride", titel: "Hybride trainen", tekst: "Log hardlopen, fietsen of zwemmen naast je krachttraining. RSLNT waarschuwt als een zware benendag en een harde duurtraining te dicht op elkaar vallen.", pad: "/duur.html", anker: "hybride" },
  { sleutel: "delen", titel: "Exporteren en delen met je trainer", tekst: "Al je sets als spreadsheet (CSV), en een leeslink voor je trainer of fysio die je zelf kiest, laat verlopen of intrekt.", pad: "/delen.html", anker: "delen" },
  { sleutel: "pijn", titel: "Pijnlogboek", tekst: "Pijn per plek per week, bij welke oefeningen, en je eigen notities. Handig om aan je fysio te laten zien.", pad: "/pijn.html", anker: "pijnlogboek" },
];

/**
 * Een Pro-plek voor wie nog geen Pro heeft: wat het is en waar je het krijgt. Laat zien dat het
 * bestaat zonder iets van de gratis basis weg te halen of ervoor te zetten.
 * @param sleutels welke onderdelen uit PRO_ONDERDELEN
 */
function proSlotHtml(titel, tekst, sleutels = []) {
  const punten = PRO_ONDERDELEN.filter((o) => sleutels.includes(o.sleutel));
  return `
    <div class="pro-slot-kop"><span class="badge pro-badge">Pro</span><h2>${escapeHtml(titel)}</h2></div>
    <p class="subtitle">${escapeHtml(tekst)}</p>
    ${punten.length ? `<details class="pro-slot-meer"><summary>Wat zit erin?</summary><ul>${punten.map((p) => `<li><strong>${escapeHtml(p.titel)}.</strong> ${escapeHtml(p.tekst)}</li>`).join("")}</ul></details>` : ""}
    <div class="knop-rij"><a class="knop-link secondary" href="/pro.html">Bekijk Pro</a>${
      punten[0] ? `<a class="text-link" href="/wetenschap.html#${punten[0].anker}">Hoe werkt het?</a>` : ""
    }</div>`;
}

/** Vult een element met een Pro-plek en maakt het zichtbaar. */
function toonProSlot(element, titel, tekst, sleutels) {
  if (!element) return;
  element.classList.add("pro-slot");
  element.innerHTML = proSlotHtml(titel, tekst, sleutels);
  element.hidden = false;
}

// ---------- Uitgelicht: Schema op maat in je eigen woorden (Pro) ----------
// Eén kaart, op Vandaag, Schema en de Pro-pagina. Met Pro: "Vertel het" (naar het invulveld).
// Zonder Pro: wat het is en waar je het krijgt, nooit vóór de gratis inhoud van een pagina.

const WENS_GEBRUIKT = "rslnt-wens-gebruikt";
const WENS_WEGGEKLIKT = "rslnt-wens-weggeklikt";
const MICROFOON_SVG =
  '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/><path d="M8 21h8"/></svg>';

function lokaal(sleutel, waarde) {
  try {
    if (waarde === undefined) return localStorage.getItem(sleutel);
    localStorage.setItem(sleutel, waarde);
  } catch {
    return null;
  }
  return null;
}

/**
 * Zet de kaart in een element.
 * @param pro heeft de gebruiker Pro
 * @param wegklikbaar met "Niet nu" (Vandaag); verdwijnt ook zodra je het één keer gebruikte
 */
function toonWensKaart(element, pro, { wegklikbaar = false, compact = false } = {}) {
  if (!element) return;
  if (wegklikbaar && (lokaal(WENS_GEBRUIKT) || lokaal(WENS_WEGGEKLIKT))) return;
  element.classList.add("wens-kaart");
  element.classList.toggle("wens-kaart-compact", compact);
  // Compact: één rij (op Vandaag), zodat de kaart niet meer ruimte pakt dan je training.
  if (compact) {
    element.innerHTML = `
    <a class="wens-compact" href="${pro ? "/personaliseren.html#wens" : "/pro.html"}">
      <span class="wens-kaart-icoon">${MICROFOON_SVG}</span>
      <span class="wens-compact-tekst"><strong>Zeg wat je wilt. RSLNT maakt je schema.</strong><span>${pro ? "Typ of spreek het in" : "Nieuw in Pro"}</span></span>
    </a>
    ${wegklikbaar ? '<button type="button" class="wens-weg" data-wens-weg aria-label="Niet nu">×</button>' : ""}`;
  } else element.innerHTML = `
    <div class="wens-kaart-icoon">${MICROFOON_SVG}</div>
    <div class="wens-kaart-inhoud">
      <p class="wens-kaart-label"><span class="badge pro-badge">Pro</span> Nieuw</p>
      <h2>Zeg wat je wilt. RSLNT maakt je schema.</h2>
      <p class="wens-kaart-voorbeeld">“Sterkere billen en rug, drie keer per week een uur, thuis met dumbbells. Mijn schouder zeurt soms.”</p>
      <p class="wens-kaart-tekst">Typ of spreek het in je eigen woorden in. RSLNT zet alles voor je klaar; jij kijkt het na en traint.</p>
      <div class="knop-rij">
        ${pro ? '<a class="knop-link" href="/personaliseren.html#wens">Vertel het</a>' : '<a class="knop-link" href="/pro.html">Bekijk Pro</a>'}
        ${wegklikbaar ? '<button type="button" class="text-link" data-wens-weg>Niet nu</button>' : ""}
      </div>
    </div>`;
  element.hidden = false;
  element.querySelector("[data-wens-weg]")?.addEventListener("click", () => {
    lokaal(WENS_WEGGEKLIKT, "1");
    element.hidden = true;
  });
}

/** Maakt van een API-fout één leesbare zin, inclusief de eerste veldfout als die er is. */
function foutTekst(fout) {
  if (fout.status === undefined) return "Geen verbinding. Probeer het zo opnieuw.";
  const details = fout.data?.details;
  if (details) {
    const eerste = Object.values(details).flat()[0];
    if (eerste) return eerste;
  }
  return fout.data?.bericht || FOUTTEKSTEN[fout.data?.errorCode] || "Er ging iets mis. Probeer het opnieuw.";
}

// ---------- Sessie ----------

const OFFLINE = { offline: true };
let sessieBelofte;

/** De ingelogde gebruiker, null als je niet ingelogd bent, of OFFLINE zonder verbinding. */
function haalSessie() {
  sessieBelofte ??= fetch("/api/auth/sessie")
    .then((r) => (r.ok ? r.json() : { gebruiker: null }))
    .then((d) => d.gebruiker)
    .catch(() => OFFLINE);
  return sessieBelofte;
}

const OPENBARE_PAGINAS = ["/welkom.html", "/inloggen.html", "/registreren.html", "/bevestigen.html", "/wachtwoord-vergeten.html", "/wachtwoord-resetten.html", "/privacy.html"];

/** Niet ingelogd: het beginscherm gaat naar het portaal, een andere pagina naar inloggen met de weg terug. */
function naarInloggen() {
  if (OPENBARE_PAGINAS.includes(location.pathname)) return;
  if (location.pathname === "/" || location.pathname === "/index.html") {
    window.location.href = "/welkom.html";
    return;
  }
  window.location.href = `/inloggen.html?terug=${encodeURIComponent(location.pathname + location.search)}`;
}

/** Voor pagina's achter de login. Zonder verbinding laten we je erin: in de sportschool met
 *  slecht bereik moet je kunnen blijven loggen, de server controleert straks toch. */
async function vereisSessie() {
  const gebruiker = await haalSessie();
  if (!gebruiker) {
    naarInloggen();
    return new Promise(() => {}); // pagina blijft staan tot de redirect er is
  }
  return gebruiker;
}

/**
 * Uitloggen ruimt ook op wat op deze telefoon staat: de offline-kopieën van je pagina's en gegevens
 * en de wachtrij. Zo ziet iemand anders die hier inlogt niets van jou.
 */
async function uitloggen() {
  const wachtend = leesWachtrij().length;
  if (wachtend && !confirm(`Er ${wachtend === 1 ? "staat nog 1 set" : `staan nog ${wachtend} sets`} klaar om te versturen. Uitloggen gooit ${wachtend === 1 ? "die" : "ze"} weg. Toch uitloggen?`)) {
    return;
  }
  await fetch("/api/auth/uitloggen", { method: "POST" }).catch(() => {});
  try {
    localStorage.removeItem(WACHTRIJ_SLEUTEL);
  } catch {
    // geen opslag beschikbaar: niets op te ruimen
  }
  if ("caches" in window) {
    try {
      for (const naam of await caches.keys()) await caches.delete(naam);
    } catch {
      // cache niet bereikbaar: de service worker ververst bij de volgende keer online
    }
  }
  window.location.href = "/welkom.html";
}

// ---------- Uitloggen na 15 minuten niets doen ----------
// De server dwingt het af: het sessietoken is 15 minuten geldig en alleen een verzoek dat jij
// doet geeft een nieuw (zie backend/src/auth.ts). Dit stuk zorgt dat de pagina daarbij past:
// - Doe je wel iets maar gaat er geen verzoek uit (lang lezen, typen), dan vraagt hij om de
//   paar minuten de sessie op, zodat je niet midden in een formulier uitgelogd raakt.
// - Doe je 15 minuten niets, dan logt de pagina je zelf uit en ruimt de offline-kopieën op,
//   zodat wie daarna de telefoon oppakt je gegevens niet meer op het scherm ziet staan.
// De laatste activiteit staat in localStorage, zodat twee open tabbladen elkaar niet uitloggen.

const INACTIEF_NA_MS = 15 * 60 * 1000;
const VERLENG_ELKE_MS = 4 * 60 * 1000;
const ACTIEF_SLEUTEL = "rslnt-laatst-actief";
let laatstActief = Date.now();
let sessieVerlengdOp = Date.now();
let uitgelogdWegensInactiviteit = false;

function leesLaatstActief() {
  try {
    return Math.max(laatstActief, Number(localStorage.getItem(ACTIEF_SLEUTEL)) || 0);
  } catch {
    return laatstActief;
  }
}

function merkActiviteit() {
  const nu = Date.now();
  // Hooguit één keer per tien seconden schrijven: scrollen vuurt tientallen keren per seconde.
  if (nu - laatstActief < 10000) return;
  laatstActief = nu;
  try {
    localStorage.setItem(ACTIEF_SLEUTEL, String(nu));
  } catch {
    // privémodus: dan telt alleen dit tabblad
  }
  houdSessieWakker();
}

function houdSessieWakker() {
  if (Date.now() - sessieVerlengdOp < VERLENG_ELKE_MS || !navigator.onLine) return;
  sessieVerlengdOp = Date.now();
  fetch("/api/auth/sessie").catch(() => {});
}

function controleerInactiviteit() {
  if (uitgelogdWegensInactiviteit) return;
  if (Date.now() - leesLaatstActief() < INACTIEF_NA_MS) return;
  uitgelogdWegensInactiviteit = true;
  uitloggenNaInactiviteit();
}

/**
 * Anders dan de knop Uitloggen blijft de wachtrij staan: wie na een lange rust zijn laatste sets
 * nog niet verstuurd had, raakt die niet kwijt. Na opnieuw inloggen gaan ze alsnog door; logt
 * iemand anders in, dan weigert de server ze (ze horen niet bij dat account) en vallen ze weg.
 * De offline-kopieën van pagina's en gegevens gaan wél weg: dat is wat een ander zou zien.
 */
async function uitloggenNaInactiviteit() {
  await fetch("/api/auth/uitloggen", { method: "POST", keepalive: true }).catch(() => {});
  if ("caches" in window) {
    try {
      for (const naam of await caches.keys()) await caches.delete(naam);
    } catch {
      // cache niet bereikbaar: de service worker ververst bij de volgende keer online
    }
  }
  window.location.href = `/inloggen.html?reden=inactief&terug=${encodeURIComponent(location.pathname + location.search)}`;
}

function bewaakInactiviteit() {
  if (!document.body.classList.contains("app")) return;
  for (const soort of ["pointerdown", "keydown", "scroll", "touchstart", "input"]) {
    window.addEventListener(soort, merkActiviteit, { passive: true, capture: true });
  }
  // Timers staan stil als de telefoon op slot gaat: bij terugkomen meteen kijken.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") controleerInactiviteit();
  });
  window.addEventListener("pageshow", controleerInactiviteit);
  setInterval(controleerInactiviteit, 15000);
}

// ---------- Offline-wachtrij ----------
// Alles wat je tijdens een training opslaat gaat via deze wachtrij. Valt de verbinding weg,
// dan blijft het in localStorage staan en gaat het vanzelf door zodra er weer bereik is.
// Elk item heeft een sleutel (bijv. de plek van een set): een nieuwere versie vervangt een
// oudere die nog niet verstuurd was, zodat er nooit iets ouds overheen geschreven wordt.

const WACHTRIJ_SLEUTEL = "rslnt-wachtrij";
const OPNIEUW_NA_MS = 10000;

function leesWachtrij() {
  try {
    return JSON.parse(localStorage.getItem(WACHTRIJ_SLEUTEL)) || [];
  } catch {
    return [];
  }
}

function schrijfWachtrij(lijst) {
  try {
    localStorage.setItem(WACHTRIJ_SLEUTEL, JSON.stringify(lijst));
  } catch {
    // Privémodus of vol: dan werkt alleen direct versturen. Niets aan te doen.
  }
}

function meldWachtrij() {
  const aantal = leesWachtrij().length;
  window.dispatchEvent(new CustomEvent("wachtrij", { detail: { aantal } }));
  const el = document.getElementById("wachtrij-indicator");
  if (el) {
    el.hidden = aantal === 0;
    el.textContent = `${aantal} wacht op verbinding`;
  }
}

/** Zet een schrijfactie in de wachtrij en probeert meteen te versturen. */
function verstuurViaWachtrij({ sleutel, pad, methode, body }) {
  const lijst = leesWachtrij().filter((item) => item.sleutel !== sleutel);
  lijst.push({ sleutel, pad, methode, body, versie: `${Date.now()}-${Math.random()}` });
  schrijfWachtrij(lijst);
  meldWachtrij();
  return verwerkWachtrij();
}

let wachtrijBezig = null;
let opnieuwTimer = null;

function verwerkWachtrij() {
  // Vrijgeven via .finally(): dat loopt altijd ná het toewijzen, ook als er niets te doen is.
  wachtrijBezig ??= verwerk().finally(() => {
    wachtrijBezig = null;
    meldWachtrij();
  });
  return wachtrijBezig;
}

async function verwerk() {
  for (;;) {
    const item = leesWachtrij()[0];
    if (!item) break;
    try {
      await api(item.pad, { methode: item.methode, body: item.body });
    } catch (fout) {
      const tijdelijk = fout.status === undefined || fout.status >= 500 || fout.status === 429;
      if (tijdelijk || fout.status === 401) {
        clearTimeout(opnieuwTimer);
        opnieuwTimer = setTimeout(verwerkWachtrij, OPNIEUW_NA_MS);
        break;
      }
      // 400/404: dit gaat nooit lukken. Weggooien, anders blokkeert het de rest.
      window.dispatchEvent(new CustomEvent("wachtrij-fout", { detail: { item, bericht: foutTekst(fout) } }));
    }
    // Alleen deze versie weghalen: is er intussen een nieuwere, dan gaat die als volgende.
    schrijfWachtrij(leesWachtrij().filter((i) => i.versie !== item.versie));
    meldWachtrij();
  }
}

window.addEventListener("online", verwerkWachtrij);

// ---------- Balk en tabbalk ----------

const ICONEN = {
  vandaag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>',
  lichaam: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="4.5" r="2.2"/><path d="M5 8.5h14M12 8.5v6M12 14.5 8.5 21M12 14.5l3.5 6.5"/></svg>',
  voortgang: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20h18"/><path d="M4 16l5-5 4 3 7-8"/><path d="M15 6h5v5"/></svg>',
  schema: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  wetenschap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/><path d="M9 8h7M9 12h5"/></svg>',
};

const TABS = [
  { href: "/", label: "Vandaag", icoon: "vandaag", match: (p) => p === "/" || p === "/index.html" || p.startsWith("/training") || p.startsWith("/duur") },
  { href: "/lichaam.html", label: "Lichaam", icoon: "lichaam", match: (p) => p.startsWith("/lichaam") || p.startsWith("/gewicht") || p.startsWith("/pijn") },
  { href: "/voortgang.html", label: "Voortgang", icoon: "voortgang", match: (p) => p.startsWith("/voortgang") },
  { href: "/schema.html", label: "Schema", icoon: "schema", match: (p) => p.startsWith("/schema") || p.startsWith("/bibliotheek") || p.startsWith("/personaliseren") || p.startsWith("/blokken") },
  { href: "/wetenschap.html", label: "Wetenschap", icoon: "wetenschap", match: (p) => p.startsWith("/wetenschap") },
];

function tekenBalk() {
  const houder = document.getElementById("balk");
  if (!houder) return;
  const ingelogd = document.body.classList.contains("app");
  houder.className = "balkhouder";
  houder.innerHTML = `
    <div class="balk">
      <a href="/" class="merk" aria-label="LuzeX RSLNT — naar vandaag">
        <span class="brand-logo" role="img" aria-label="RSLNT — Trainen. Herstellen. Sterker."></span>
      </a>
      <div class="balk-acties">
        <span class="wachtrij-indicator" id="wachtrij-indicator" role="status" hidden></span>
        ${
          ingelogd
            ? '<a class="text-link" href="/account.html">Account</a>'
            : location.pathname === "/inloggen.html"
              ? '<a class="text-link" href="/registreren.html">Account maken</a>'
              : '<a class="text-link" href="/inloggen.html">Inloggen</a>'
        }
      </div>
    </div>`;
}

function tekenTabbalk() {
  if (!document.body.classList.contains("app")) return;
  const nav = document.createElement("nav");
  nav.className = "tabbalk";
  nav.setAttribute("aria-label", "Hoofdnavigatie");
  nav.innerHTML = TABS.map((tab) => {
    const actief = tab.match(location.pathname);
    return `<a href="${tab.href}"${actief ? ' class="actief" aria-current="page"' : ""}>${ICONEN[tab.icoon]}<span>${tab.label}</span></a>`;
  }).join("");
  document.body.append(nav);
}

// Alleen op de openbare pagina's (welkom, privacy) staat een #voet-element — in de app zelf is
// er geen ruimte voor en zit de navigatie al in de tabbalk. Zelfde opbouw als CMMNTY: het
// LuzeX-logo in de voettekst verwijst naar luzex.nl, net als in ACCRD en CMMNTY.
function tekenVoet() {
  const voet = document.getElementById("voet");
  if (!voet) return;
  voet.className = "voet";
  voet.innerHTML = `
    <div class="voet-boven">
      <div class="voet-merk">
        <a href="https://luzex.nl" class="brand-logo" role="img" aria-label="RSLNT — Trainen. Herstellen. Sterker."></a>
        <p class="voet-tagline">Sterker worden, zonder giswerk. Een app van LuzeX.</p>
      </div>
      <div class="voet-kolom">
        <p class="voet-kop">RSLNT</p>
        <a href="/registreren.html">Gratis account maken</a>
        <a href="/wetenschap.html">Wetenschap</a>
        <a href="/privacy.html">Privacy</a>
      </div>
      <div class="voet-kolom">
        <p class="voet-kop">LuzeX</p>
        <a href="https://luzex.nl" target="_blank" rel="noopener">luzex.nl</a>
        <a href="https://accrd.luzex.nl" target="_blank" rel="noopener">ACCRD</a>
        <a href="mailto:info@luzex.nl">Contact</a>
      </div>
    </div>
    <p class="voet-copyright">© ${new Date().getFullYear()} LuzeX. Alle rechten voorbehouden.</p>`;
}

tekenBalk();
tekenTabbalk();
tekenVoet();
meldWachtrij();
verwerkWachtrij();
bewaakInactiviteit();

// De service worker houdt de pagina's beschikbaar als het bereik wegvalt (zie /sw.js).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
