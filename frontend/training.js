// Het trainingsscherm. Eén kaart per oefening met wat je vorige keer deed, het voorstel en de
// sets. Alles wat je opslaat gaat via de offline-wachtrij (common.js): bij slecht bereik blijft
// het op je telefoon staan tot het weer kan.

const trainingId = queryParam("id");
const oefeningenEl = document.getElementById("oefeningen");
const foutEl = document.getElementById("fout");
const notitieEl = document.getElementById("notitie");
const afrondenKnop = document.getElementById("afronden");

let detail = null;
/** Per oefening (TrainingOefening-id) de rijen op het scherm. */
const rijenPer = new Map();
const opslaanTimers = new Map();
/** Oefeningen waarvan de wissellijst openstaat. */
const wisselOpen = new Set();
/**
 * Inklappen: een opgeslagen set wordt één regel, een oefening met al haar sets één kaartje. Zo
 * staat bovenaan wat je nog moet doen. Wat je zelf weer openklapt, klappen we niet vanzelf dicht.
 */
const ingeklapt = new Set();
const zelfOpen = new Set();

/** Waar het onderzoek achter een voorstel staat (wetenschap.html). */
function waaromAnker(v, o) {
  if (v.pijnRegel) return "pijn";
  if (v.actie === "terug") return "stagnatie";
  if (v.actie === "deload") return "deload";
  if (o && o.progressie && o.progressie !== "dubbel") return "progressieregels";
  return "progressie";
}

// ---------- Technieken (Pro) ----------

const TECHNIEK = {
  dropset: { soort: "drop", knop: "+ Dropset", label: "Dropset", rust: 0, hint: "Meteen door, zonder rust: ongeveer 20% lichter, tot je nog 1 rep over hebt." },
  myoreps: { soort: "myo", knop: "+ Myo-rep-set", label: "Myo-reps", rust: 15, hint: "15 seconden rust, dan 3–5 reps met hetzelfde gewicht. Herhaal tot je de reps niet meer haalt. Elke mini-set apart loggen." },
  restpauze: { soort: "restpauze", knop: "+ Rest-pause-set", label: "Rest-pause", rust: 20, hint: "15–20 seconden rust, dan zoveel reps als netjes kan met hetzelfde gewicht. Eén of twee keer." },
};
const SOORT_TECHNIEK = Object.fromEntries(Object.values(TECHNIEK).map((t) => [t.soort, t]));
const REGEL_NAMEN = { lineair: "lineair", rir: "op gevoel (RIR)", vast: "vast" };

const isWerkrij = (rij) => !rij.soort || rij.soort === "normaal";

// ---------- Schijven (gratis) ----------
// Het gewicht van je stang is per sportschool anders; je keuze blijft op deze telefoon staan.
const STANGEN = [20, 15, 10];
function stangGewicht() {
  try {
    const w = Number(localStorage.getItem("rslnt-stang"));
    return STANGEN.includes(w) ? w : 20;
  } catch {
    return 20;
  }
}

/** Zonder gewichtsstap (dead bug) geen gewichtveld; een back extension met een schijf heeft er wel een. */
function isZonderGewicht(o) {
  return o.gewichtsstap <= 0;
}

function oefeningMetId(toId) {
  return detail.oefeningen.find((o) => o.id === toId);
}

function setPad(o, nummer) {
  return `/api/trainingen/${trainingId}/oefeningen/${o.id}/sets/${nummer}`;
}

// ---------- Teksten ----------

function doelTekst(o) {
  const sets = o.minSets < o.aantalSets ? `${o.minSets}–${o.aantalSets}` : `${o.aantalSets}`;
  const reps = o.repsMin === o.repsMax ? `${o.repsMax}` : `${o.repsMin}–${o.repsMax}`;
  return `${sets} × ${reps}${o.perKant ? " p/kant" : ""}`;
}

function minSec(seconden) {
  return `${Math.floor(seconden / 60)}:${String(seconden % 60).padStart(2, "0")}`;
}

/** "RIR 2 · rust 3:00" */
function doelMetaTekst(o) {
  const delen = [];
  if (o.doelRir !== null) delen.push(`RIR ${o.doelRir}`);
  if (o.rustSeconden) delen.push(`rust ${minSec(o.rustSeconden)}`);
  return delen.join(" · ");
}

function vorigeTekst(o) {
  if (!o.vorigeKeer) return "Nog niet eerder gedaan.";
  const sets = o.vorigeKeer.sets;
  const reps = sets.map((s) => s.reps).join(", ");
  const gewichten = [...new Set(sets.map((s) => s.gewicht))];
  let kern;
  if (isZonderGewicht(o) || gewichten.every((g) => g === null)) kern = `${reps} reps`;
  else if (gewichten.length === 1) kern = `${kg(gewichten[0])} × ${reps}`;
  else kern = sets.map((s) => `${getal(s.gewicht)}×${s.reps}`).join(", ") + " (kg×reps)";
  const rir = sets.some((s) => s.rir !== null) ? ` · RIR ${sets.map((s) => s.rir ?? "–").join("/")}` : "";
  const plekken = [...new Set(sets.filter((s) => s.pijn !== null && s.pijnPlek).map((s) => PIJN_PLEKKEN[s.pijnPlek]?.toLowerCase()))];
  const pijn = sets.some((s) => s.pijn !== null)
    ? ` · pijn ${sets.map((s) => s.pijn ?? "–").join("/")}${plekken.length ? ` (${plekken.join(", ")})` : ""}`
    : "";
  return `<strong>Vorige keer</strong> (${datumKort(o.vorigeKeer.datum)}): ${escapeHtml(kern + rir + pijn)}`;
}

function voorstelWaarde(v) {
  switch (v.actie) {
    case "omhoog":
      return `↑ ${kg(v.gewicht)}`;
    case "terug":
      return v.gewicht === null ? "↓ Rustiger" : `↓ ${kg(v.gewicht)}`;
    case "gelijk":
      return v.gewicht === null ? "= Zelfde" : `= ${kg(v.gewicht)}`;
    case "moeilijker":
      return "↑ Moeilijker";
    case "deload":
      return v.gewicht === null ? "Deload" : `Deload · ${kg(v.gewicht)}`;
    default:
      return "Eerste keer";
  }
}

function voorstelHtml(v) {
  return `
    <div class="voorstel voorstel-${v.actie}">
      <span class="voorstel-waarde">${voorstelWaarde(v)}</span>
      <span class="voorstel-reden">${escapeHtml(v.reden)} <a class="waarom" href="/wetenschap.html#${waaromAnker(v, huidigeOefening)}">Waarom?</a></span>
    </div>`;
}

/** Voor waaromAnker: de oefening waarvan we nu het voorstel tekenen. */
let huidigeOefening = null;

function opwarmenHtml(o, index) {
  if (detail.training.status !== "bezig" || !o.opwarmen?.length) return "";
  // Bij basisoefeningen en de eerste oefening; een isolatieoefening halverwege is al warm.
  if (o.mechaniek !== "compound" && index > 0) return "";
  const sets = o.opwarmen.map((s) => `<li>${kg(s.gewicht)} × ${s.reps}${o.materiaal === "barbell" ? ` <span class="lijst-meta">(${escapeHtml(schijvenTekst(s.gewicht, stangGewicht()))})</span>` : ""}</li>`).join("");
  return `<details class="opwarmen"><summary>Opwarmsets</summary><ol>${sets}</ol><p class="lijst-meta">Rustig, met een korte pauze. Ze tellen niet mee. <a class="waarom" href="/wetenschap.html#opwarmsets">Waarom?</a></p></details>`;
}

function bijsturingHtml(o) {
  if (!o.bijsturing) return "";
  return `<p class="bijsturing" id="bijsturing-${o.id}"><strong>Volgende set: ${kg(o.bijsturing.gewicht)}.</strong> ${escapeHtml(o.bijsturing.reden)} <a class="waarom" href="/wetenschap.html#autoregulatie">Waarom?</a></p>`;
}

// ---------- Rijen (sets) ----------

function werkgewichtVorigeKeer(o) {
  const gewichten = (o.vorigeKeer?.sets ?? []).map((s) => s.gewicht).filter((g) => g !== null);
  return gewichten.length ? Math.min(...gewichten) : null;
}

/** Wat er in een nog niet opgeslagen set vooraf staat. */
function beginwaarden(o, nummer, vorigeRij) {
  let gewicht = null;
  if (!isZonderGewicht(o)) {
    gewicht = vorigeRij?.gewicht ?? o.voorstel.gewicht ?? werkgewichtVorigeKeer(o);
  }
  // Zelfde gewicht als vorige keer: begin bij wat je toen haalde, dan weet je wat je moet verbeteren.
  const vorigeSet = o.vorigeKeer?.sets.find((s) => s.nummer === nummer);
  const reps = o.voorstel.actie === "gelijk" && vorigeSet ? vorigeSet.reps : vorigeRij?.reps ?? o.repsMin;
  // Had je bij de vorige set pijn, dan staat het pijnblok open met dezelfde plek alvast gekozen.
  const pijnVorige = vorigeRij?.pijn != null;
  return {
    nummer,
    gewicht,
    reps,
    rir: null,
    pijn: null,
    pijnPlek: pijnVorige ? vorigeRij.pijnPlek : null,
    opgeslagen: false,
    aangeraakt: false,
    pijnOpen: pijnVorige,
    soort: "normaal",
  };
}

/** Een techniekset (Pro) na je laatste set: gewicht uit je laatste werkset. */
function techniekRij(o, nummer) {
  const t = TECHNIEK[o.techniek];
  // Uit je laatst opgeslagen werkset: wat je echt deed, niet wat er nog in een open set staat.
  const werk = rijenPer.get(o.id).filter((r) => isWerkrij(r) && r.gewicht !== null);
  const opgeslagen = werk.filter((r) => r.opgeslagen);
  const basis = (opgeslagen[opgeslagen.length - 1] ?? werk[werk.length - 1])?.gewicht ?? o.voorstel.gewicht ?? werkgewichtVorigeKeer(o);
  const stap = o.gewichtsstap || 1;
  let gewicht = null;
  if (!isZonderGewicht(o) && basis !== null) {
    // Dropset ~20% lichter, naar beneden op de stap (wat er in het rek ligt); de rest zelfde gewicht.
    gewicht = t.soort === "drop" ? Math.max(0, Math.floor((basis * 0.8) / stap + 1e-9) * stap) : basis;
    gewicht = Math.round(gewicht * 100) / 100;
  }
  return { nummer, gewicht, reps: t.soort === "drop" ? o.repsMin : 4, rir: null, pijn: null, pijnPlek: null, opgeslagen: false, aangeraakt: false, pijnOpen: false, soort: t.soort };
}

function maakRijen(o) {
  const opgeslagen = new Map(o.sets.map((s) => [s.nummer, s]));
  const aantal = Math.max(o.aantalSets, ...o.sets.map((s) => s.nummer));
  const rijen = [];
  for (let nummer = 1; nummer <= aantal; nummer++) {
    const s = opgeslagen.get(nummer);
    rijen.push(
      s
        ? { soort: "normaal", ...s, opgeslagen: true, aangeraakt: true, pijnOpen: s.pijn !== null }
        : beginwaarden(o, nummer, rijen[rijen.length - 1]),
    );
  }
  return rijen;
}

function keuzesHtml(rij, veld, max) {
  const knoppen = [];
  for (let i = 0; i <= max; i++) {
    const klasse = veld === "pijn" && i >= 4 ? "keuze pijn-grens" : "keuze";
    knoppen.push(
      `<button type="button" class="${klasse}" data-actie="${veld}" data-waarde="${i}" aria-pressed="${rij[veld] === i}">${i}</button>`,
    );
  }
  return knoppen.join("");
}

function plekkenHtml(rij) {
  return Object.entries(PIJN_PLEKKEN)
    .map(([plek, naam]) => `<button type="button" class="plek" data-actie="pijnPlek" data-waarde="${plek}" aria-pressed="${rij.pijnPlek === plek}">${naam}</button>`)
    .join("");
}

function pijnKnopTekst(rij) {
  if (rij.pijn === null) return "Pijn?";
  return `Pijn ${rij.pijn}${rij.pijnPlek ? ` · ${PIJN_PLEKKEN[rij.pijnPlek].toLowerCase()}` : ""}`;
}

/** Alle geplande werksets opgeslagen (en een techniekset gedaan als die in het schema staat). */
function isKlaar(o) {
  const rijen = rijenPer.get(o.id) ?? [];
  const werk = rijen.filter((r) => r.opgeslagen && isWerkrij(r)).length;
  return werk >= o.aantalSets;
}

/** Klap dicht als de oefening klaar is, behalve als je hem zelf openklapte of nog een techniekset kunt doen. */
function klapDichtAlsKlaar(o) {
  if (!isKlaar(o) || zelfOpen.has(o.id)) return false;
  const techniekGedaan = (rijenPer.get(o.id) ?? []).some((r) => r.opgeslagen && !isWerkrij(r));
  if (o.techniek && TECHNIEK[o.techniek] && !techniekGedaan && detail.training.status === "bezig") return false;
  ingeklapt.add(o.id);
  return true;
}

/** "60 kg × 8, 8, 7" of "20×10, 22,5×8 (kg×reps)", met een techniekset erachter. */
function setsKort(o, rijen) {
  const werk = rijen.filter((r) => r.opgeslagen && isWerkrij(r));
  const techniek = rijen.filter((r) => r.opgeslagen && !isWerkrij(r));
  const gewichten = [...new Set(werk.map((r) => r.gewicht))];
  let kern;
  if (isZonderGewicht(o) || gewichten.every((g) => g === null)) kern = `${werk.map((r) => r.reps).join(", ")} reps`;
  else if (gewichten.length === 1) kern = `${kg(gewichten[0])} × ${werk.map((r) => r.reps).join(", ")}`;
  else kern = werk.map((r) => `${getal(r.gewicht)}×${r.reps}`).join(", ") + " (kg×reps)";
  const extra = techniek.length ? ` + ${techniek.length} ${(SOORT_TECHNIEK[techniek[0].soort]?.label ?? "extra").toLowerCase()}` : "";
  return `${werk.length} ${werk.length === 1 ? "set" : "sets"} · ${kern}${extra}`;
}

/** Eén opgeslagen set als regel: wat je deed, tik om aan te passen. */
function setDichtHtml(o, rij) {
  const delen = [isWerkrij(rij) ? `Set ${rij.nummer}` : `${SOORT_TECHNIEK[rij.soort]?.label ?? rij.soort}`];
  delen.push(isZonderGewicht(o) || rij.gewicht === null ? `${rij.reps} reps` : `${kg(rij.gewicht)} × ${rij.reps}`);
  if (rij.rir !== null) delen.push(`RIR ${rij.rir}`);
  if (rij.pijn !== null) delen.push(`pijn ${rij.pijn}${rij.pijnPlek ? ` (${PIJN_PLEKKEN[rij.pijnPlek].toLowerCase()})` : ""}`);
  return `
    <div class="set opgeslagen set-dicht" data-to="${o.id}" data-nummer="${rij.nummer}">
      <button type="button" class="set-regel" data-actie="set-open" aria-label="${escapeHtml(delen.join(", "))}, aanpassen">
        <span>${escapeHtml(delen.join(" · "))}</span><span class="set-status">✓ Aanpassen</span>
      </button>
    </div>`;
}

function setHtml(o, rij) {
  if (rij.opgeslagen && !rij.open) return setDichtHtml(o, rij);
  const lg = isZonderGewicht(o);
  const gewichtVeld = lg
    ? ""
    : `<div>
        <span class="veld-label">Gewicht (kg)</span>
        <div class="stepper">
          <button type="button" data-actie="gewicht-min" aria-label="Gewicht omlaag">−</button>
          <input data-veld="gewicht" inputmode="decimal" autocomplete="off" aria-label="Gewicht set ${rij.nummer} in kg"
                 value="${rij.gewicht === null ? "" : getal(rij.gewicht)}" placeholder="kg" />
          <button type="button" data-actie="gewicht-plus" aria-label="Gewicht omhoog">+</button>
        </div>
      </div>`;
  // Pro: de bijsturing staat boven de set waar hij over gaat, de eerste open werkset.
  const eersteOpen = rijenPer.get(o.id)?.find((r) => !r.opgeslagen && isWerkrij(r));
  const sturing = detail.training.status === "bezig" && eersteOpen === rij ? bijsturingHtml(o) : "";
  return `
    <div class="set${rij.opgeslagen ? " opgeslagen" : ""}" data-to="${o.id}" data-nummer="${rij.nummer}">
      ${sturing}
      <div class="set-kop">
        <span class="set-nummer">${
          isWerkrij(rij)
            ? `Set ${rij.nummer}${rij.nummer > o.aantalSets ? " (extra)" : ""}`
            : `<span class="set-soort">${escapeHtml(SOORT_TECHNIEK[rij.soort]?.label ?? rij.soort)}</span> · set ${rij.nummer}`
        }</span>
        <button type="button" class="secondary pijn-knop${rij.pijn !== null && rij.pijn >= 4 ? " pijn-hoog" : ""}" data-actie="pijn-open" aria-expanded="${rij.pijnOpen}">${pijnKnopTekst(rij)}</button>
      </div>
      <div class="set-velden${lg ? " enkel" : ""}">
        ${gewichtVeld}
        <div>
          <span class="veld-label">Reps${o.perKant ? " p/kant" : ""}</span>
          <div class="stepper">
            <button type="button" data-actie="reps-min" aria-label="Reps omlaag">−</button>
            <input data-veld="reps" inputmode="numeric" autocomplete="off" aria-label="Reps set ${rij.nummer}"
                   value="${rij.reps ?? ""}" />
            <button type="button" data-actie="reps-plus" aria-label="Reps omhoog">+</button>
          </div>
        </div>
      </div>
      ${schijvenHtml(o, rij)}
      ${isWerkrij(rij) ? "" : `<p class="techniek-hint">${escapeHtml(SOORT_TECHNIEK[rij.soort]?.hint ?? "")}</p>`}
      <div class="keuze-rij">
        <span class="veld-label">RIR</span>
        <div class="keuzes" role="group" aria-label="Reps in reserve">${keuzesHtml(rij, "rir", 4)}</div>
      </div>
      <div class="pijn-blok" ${rij.pijnOpen ? "" : "hidden"}>
        <div class="keuze-rij">
          <span class="veld-label">Pijn</span>
          <div class="keuzes schaal-11" role="group" aria-label="Pijn 0 tot 10">${keuzesHtml(rij, "pijn", 10)}</div>
        </div>
        <div class="keuze-rij plek-rij">
          <span class="veld-label">Waar</span>
          <div class="plekken" role="group" aria-label="Waar heb je pijn?">${plekkenHtml(rij)}</div>
        </div>
      </div>
      <div class="set-acties">
        <button type="button" class="opslaan" data-actie="opslaan">Set ${rij.nummer} opslaan</button>
        ${rij.opgeslagen ? '<span class="set-status">Opgeslagen</span><button type="button" class="text-link gevaar-link" data-actie="wissen">Wis set</button>' : ""}
      </div>
    </div>`;
}

/** Bij een stang: welke schijven per kant. Tik op de stang om 20/15/10 kg te kiezen. */
function schijvenHtml(o, rij) {
  if (o.materiaal !== "barbell" || rij.gewicht === null) return "";
  const stang = stangGewicht();
  return `<div class="schijven"><span>Schijven: ${escapeHtml(schijvenTekst(rij.gewicht, stang))}</span><button type="button" class="text-link" data-actie="stang" aria-label="Gewicht van de stang wisselen">stang ${stang} kg</button></div>`;
}

function wisselHtml(o) {
  const rijen = rijenPer.get(o.id);
  const kanWisselen = detail.training.status === "bezig" && o.alternatieven.length > 0 && !rijen.some((r) => r.opgeslagen);
  if (!kanWisselen) return "";
  if (!wisselOpen.has(o.id)) {
    return `<button type="button" class="text-link wissel-knop" data-actie="wissel-open">⇄ ${o.gewisseld ? "Andere oefening" : "Wisselen (machine bezet?)"}</button>`;
  }
  const knoppen = o.alternatieven
    .map((a) => `<button type="button" class="secondary" data-actie="wissel-naar" data-oefening="${a.id}">${escapeHtml(a.naam)}</button>`)
    .join("");
  return `
    <div class="wissel-lijst">
      <span class="veld-label">Wisselen voor vandaag</span>
      <div class="knop-rij">${knoppen}<button type="button" class="text-link" data-actie="wissel-open">Annuleren</button></div>
    </div>`;
}

function oefeningHtml(o, index) {
  const rijen = rijenPer.get(o.id);
  huidigeOefening = o;
  if (ingeklapt.has(o.id)) {
    return `
    <section class="panel oefening oefening-dicht" id="oefening-${o.id}" data-to="${o.id}">
      <button type="button" class="oefening-dicht-knop" data-actie="oefening-open" aria-expanded="false">
        <span><strong>${escapeHtml(o.naam)}</strong><br /><span class="lijst-meta">✓ ${escapeHtml(setsKort(o, rijen))}</span></span>
        <span aria-hidden="true">▾</span>
      </button>
    </section>`;
  }
  const badges = [
    o.supersetGroep ? `<span class="badge superset-badge">Superset ${escapeHtml(o.supersetGroep)}</span>` : "",
    o.gewisseld ? `<span class="badge">In plaats van ${escapeHtml(o.gewisseld.van)}</span>` : "",
    o.progressie && o.progressie !== "dubbel" ? `<span class="badge">Regel: ${escapeHtml(REGEL_NAMEN[o.progressie] ?? o.progressie)}</span>` : "",
    o.techniek ? `<span class="badge">${escapeHtml(TECHNIEK[o.techniek]?.label ?? o.techniek)}</span>` : "",
  ].join("");
  const meta = doelMetaTekst(o);
  return `
    <section class="panel oefening" id="oefening-${o.id}" data-to="${o.id}">
      <div class="oefening-kop">
        <h2>${escapeHtml(o.naam)}</h2>
        <span class="doel">${doelTekst(o)}</span>
      </div>
      ${isKlaar(o) ? '<button type="button" class="text-link inklappen" data-actie="oefening-dicht">Inklappen ▴</button>' : ""}
      ${meta || o.bibliotheekId ? `<p class="doel-meta">${meta}${meta && o.bibliotheekId ? " · " : ""}${
        o.bibliotheekId ? `<a class="waarom" href="/bibliotheek.html?id=${encodeURIComponent(o.bibliotheekId)}">Uitleg en foto's</a>` : ""
      }</p>` : ""}
      ${badges.trim() ? `<div class="oefening-badges">${badges}</div>` : ""}
      ${o.cue ? `<p class="cue">${escapeHtml(o.cue)}</p>` : ""}
      ${wisselHtml(o)}
      <p class="vorige">${vorigeTekst(o)}</p>
      ${voorstelHtml(o.voorstel)}
      ${o.blokRichtgewicht ? `<p class="richtgewicht"><strong>Richtgewicht: ${kg(o.blokRichtgewicht.gewicht)}.</strong> ${escapeHtml(o.blokRichtgewicht.reden)} <a class="waarom" href="/wetenschap.html#periodisering">Waarom?</a></p>` : ""}
      ${opwarmenHtml(o, index)}
      <div class="sets">${rijen.map((rij) => setHtml(o, rij)).join("")}</div>
      <div class="knop-rij">
        <button type="button" class="secondary set-extra" data-actie="extra-set">+ Extra set</button>
        ${o.techniek && TECHNIEK[o.techniek] ? `<button type="button" class="secondary set-extra" data-actie="extra-techniek">${TECHNIEK[o.techniek].knop}</button>` : ""}
      </div>
    </section>`;
}

/** Tekent één set opnieuw (na een tik); invoervelden met focus laten we met rust. */
function tekenSet(o, rij) {
  const oud = oefeningenEl.querySelector(`.set[data-to="${o.id}"][data-nummer="${rij.nummer}"]`);
  const sjabloon = document.createElement("template");
  sjabloon.innerHTML = setHtml(o, rij).trim();
  if (oud) oud.replaceWith(sjabloon.content.firstChild);
  else oefeningenEl.querySelector(`#oefening-${o.id} .sets`)?.append(sjabloon.content.firstChild);
}

/** Tekent één oefening opnieuw (in- of uitklappen), de rest blijft staan. */
function tekenOefening(o) {
  const oud = document.getElementById(`oefening-${o.id}`);
  if (!oud) return;
  const sjabloon = document.createElement("template");
  sjabloon.innerHTML = oefeningHtml(o, detail.oefeningen.indexOf(o)).trim();
  oud.replaceWith(sjabloon.content.firstChild);
}

// ---------- Opslaan ----------

function verstuurSet(o, rij) {
  return verstuurViaWachtrij({
    sleutel: `set:${o.id}:${rij.nummer}`,
    pad: setPad(o, rij.nummer),
    methode: "PUT",
    body: {
      gewicht: isZonderGewicht(o) ? null : rij.gewicht,
      reps: rij.reps,
      rir: rij.rir,
      pijn: rij.pijn,
      pijnPlek: rij.pijn === null ? null : rij.pijnPlek,
      soort: rij.soort ?? "normaal",
    },
  });
}

function controleer(o, rij) {
  if (!isZonderGewicht(o) && (rij.gewicht === null || rij.gewicht < 0)) return "Vul een gewicht in.";
  if (rij.reps === null || rij.reps < 0 || !Number.isInteger(rij.reps)) return "Vul het aantal reps in.";
  return null;
}

/** Een al opgeslagen set die je aanpast, wordt na een korte pauze opnieuw bewaard. */
function bewaarStraks(o, rij) {
  if (!rij.opgeslagen) return;
  const sleutel = `${o.id}:${rij.nummer}`;
  clearTimeout(opslaanTimers.get(sleutel));
  opslaanTimers.set(
    sleutel,
    setTimeout(() => {
      if (!controleer(o, rij)) verstuurSet(o, rij);
    }, 600),
  );
}

function slaOp(o, rij) {
  const probleem = controleer(o, rij);
  if (probleem) {
    foutEl.textContent = `${o.naam}, set ${rij.nummer}: ${probleem}`;
    return;
  }
  foutEl.textContent = "";
  rij.opgeslagen = true;
  rij.aangeraakt = true;
  rij.open = false;
  const verstuurd = verstuurSet(o, rij);
  tekenSet(o, rij);
  tekenTeller();
  if (detail.pro && isWerkrij(rij)) verstuurd.then(() => haalBijsturing(o));

  // De volgende set neemt het gewicht en de reps over, zolang je die nog niet zelf hebt aangepast.
  const rijen = rijenPer.get(o.id);
  const volgende = rijen.find((r) => r.nummer === rij.nummer + 1);
  if (volgende && !volgende.opgeslagen && !volgende.aangeraakt && isWerkrij(volgende) === isWerkrij(rij)) {
    if (!isZonderGewicht(o)) volgende.gewicht = rij.gewicht;
    // Pijn bij deze set: bij de volgende staat het pijnblok open, met dezelfde plek alvast gekozen.
    if (rij.pijn !== null) Object.assign(volgende, { pijnOpen: true, pijnPlek: volgende.pijnPlek ?? rij.pijnPlek });
    tekenSet(o, volgende);
  }
  // Laatste set gedaan: de oefening klapt in en je gaat door naar de volgende.
  if (!ingeklapt.has(o.id) && klapDichtAlsKlaar(o)) tekenOefening(o);
  scrollNaarVolgende(o, rij);
  startRust(o, isWerkrij(rij) ? undefined : SOORT_TECHNIEK[rij.soort]?.rust);
}

/**
 * Pro: het gewicht voor je volgende set, berekend op de server uit wat je vandaag al deed. Pas
 * als de set echt binnen is (de wachtrij is leeg), en een set die je zelf al aanpaste blijft zoals
 * hij is. Zonder bereik: geen bijsturing, de rest werkt gewoon.
 */
async function haalBijsturing(o) {
  if (leesWachtrij().length > 0) return;
  try {
    const vers = await api(`/api/trainingen/${trainingId}`);
    const nieuw = vers.oefeningen.find((x) => x.id === o.id);
    if (!nieuw) return;
    o.bijsturing = nieuw.bijsturing;
    document.getElementById(`oefening-${o.id}`)?.querySelectorAll(".bijsturing").forEach((el) => el.remove());
    const volgende = rijenPer.get(o.id).find((r) => !r.opgeslagen && isWerkrij(r));
    if (!volgende) return;
    if (o.bijsturing && !volgende.aangeraakt && !isZonderGewicht(o)) volgende.gewicht = o.bijsturing.gewicht;
    tekenSet(o, volgende);
  } catch {
    // geen verbinding
  }
}

/** Na een set: door naar de volgende open set, of naar de volgende oefening. Eén hand, geen gescroll. */
function scrollNaarVolgende(o, rij) {
  const open = rijenPer.get(o.id).find((r) => r.nummer > rij.nummer && !r.opgeslagen);
  const doel = open
    ? oefeningenEl.querySelector(`.set[data-to="${o.id}"][data-nummer="${open.nummer}"]`)
    : document.getElementById(`oefening-${o.id}`)?.nextElementSibling;
  doel?.scrollIntoView({ behavior: "smooth", block: open ? "center" : "start" });
}

// ---------- Interactie ----------

function rijVan(element) {
  const setEl = element.closest(".set");
  if (!setEl) return null;
  const o = oefeningMetId(setEl.dataset.to);
  const rij = rijenPer.get(o.id).find((r) => r.nummer === Number(setEl.dataset.nummer));
  return { o, rij };
}

oefeningenEl.addEventListener("click", (e) => {
  const knop = e.target.closest("[data-actie]");
  if (!knop) return;
  const actie = knop.dataset.actie;

  if (actie === "wissel-open" || actie === "wissel-naar") {
    const o = oefeningMetId(knop.closest(".oefening").dataset.to);
    if (actie === "wissel-open") {
      if (wisselOpen.has(o.id)) wisselOpen.delete(o.id);
      else wisselOpen.add(o.id);
      teken();
      return;
    }
    wissel(o, knop.dataset.oefening);
    return;
  }

  if (actie === "oefening-open" || actie === "oefening-dicht") {
    const o = oefeningMetId(knop.closest(".oefening").dataset.to);
    if (actie === "oefening-open") {
      ingeklapt.delete(o.id);
      zelfOpen.add(o.id);
    } else {
      ingeklapt.add(o.id);
      zelfOpen.delete(o.id);
    }
    tekenOefening(o);
    if (actie === "oefening-dicht") document.getElementById(`oefening-${o.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }

  if (actie === "extra-techniek") {
    const o = oefeningMetId(knop.closest(".oefening").dataset.to);
    const rijen = rijenPer.get(o.id);
    const rij = techniekRij(o, (rijen[rijen.length - 1]?.nummer ?? 0) + 1);
    rijen.push(rij);
    tekenSet(o, rij);
    oefeningenEl.querySelector(`.set[data-to="${o.id}"][data-nummer="${rij.nummer}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  if (actie === "stang") {
    const volgende = STANGEN[(STANGEN.indexOf(stangGewicht()) + 1) % STANGEN.length];
    try {
      localStorage.setItem("rslnt-stang", String(volgende));
    } catch {
      // privémodus: dan alleen voor nu
    }
    teken();
    return;
  }

  if (actie === "extra-set") {
    const o = oefeningMetId(knop.closest(".oefening").dataset.to);
    const rijen = rijenPer.get(o.id);
    const laatste = rijen[rijen.length - 1];
    const rij = beginwaarden(o, (laatste?.nummer ?? 0) + 1, laatste);
    rijen.push(rij);
    tekenSet(o, rij);
    return;
  }

  const gevonden = rijVan(knop);
  if (!gevonden) return;
  const { o, rij } = gevonden;

  switch (actie) {
    case "gewicht-min":
    case "gewicht-plus": {
      const stap = o.gewichtsstap || 1;
      const huidig = rij.gewicht ?? werkgewichtVorigeKeer(o) ?? 0;
      rij.gewicht = Math.max(0, Math.round((huidig + (actie === "gewicht-plus" ? stap : -stap)) * 100) / 100);
      break;
    }
    case "reps-min":
    case "reps-plus":
      rij.reps = Math.max(0, (rij.reps ?? 0) + (actie === "reps-plus" ? 1 : -1));
      break;
    case "rir":
    case "pijn": {
      const waarde = Number(knop.dataset.waarde);
      rij[actie] = rij[actie] === waarde ? null : waarde; // nog eens tikken = leegmaken
      break;
    }
    case "pijnPlek":
      rij.pijnPlek = rij.pijnPlek === knop.dataset.waarde ? null : knop.dataset.waarde;
      break;
    case "pijn-open":
      rij.pijnOpen = !rij.pijnOpen;
      tekenSet(o, rij);
      return;
    case "set-open":
      rij.open = true;
      tekenSet(o, rij);
      return;
    case "opslaan":
      slaOp(o, rij);
      return;
    case "wissen":
      rij.opgeslagen = false;
      verstuurViaWachtrij({ sleutel: `set:${o.id}:${rij.nummer}`, pad: setPad(o, rij.nummer), methode: "DELETE" });
      tekenSet(o, rij);
      tekenTeller();
      return;
    default:
      return;
  }
  rij.aangeraakt = true;
  tekenSet(o, rij);
  bewaarStraks(o, rij);
});

oefeningenEl.addEventListener("input", (e) => {
  const veld = e.target.dataset?.veld;
  if (!veld) return;
  const { o, rij } = rijVan(e.target);
  const waarde = leesGetal(e.target.value);
  rij[veld] = veld === "reps" && waarde !== null ? Math.round(waarde) : waarde;
  rij.aangeraakt = true;
  bewaarStraks(o, rij);
});

// Na het typen het getal netjes in Nederlandse notatie terugzetten. Bewust alleen de waarde en
// niet de hele set opnieuw tekenen: dan zou de tik op "+" die de focus wegneemt verloren gaan.
oefeningenEl.addEventListener("focusout", (e) => {
  const veld = e.target.dataset?.veld;
  if (!veld) return;
  const gevonden = rijVan(e.target);
  if (!gevonden) return;
  const waarde = gevonden.rij[veld];
  e.target.value = waarde === null ? "" : veld === "gewicht" ? getal(waarde) : String(waarde);
  // De schijven onder de set meteen bij, zonder de set opnieuw te tekenen (zie hierboven).
  if (veld === "gewicht") {
    const oud = e.target.closest(".set")?.querySelector(".schijven");
    const nieuw = schijvenHtml(gevonden.o, gevonden.rij);
    if (oud) oud.outerHTML = nieuw || "";
    else if (nieuw) e.target.closest(".set-velden")?.insertAdjacentHTML("afterend", nieuw);
  }
});

let notitieTimer;
notitieEl.addEventListener("input", () => {
  clearTimeout(notitieTimer);
  notitieTimer = setTimeout(() => {
    verstuurViaWachtrij({
      sleutel: `notitie:${trainingId}`,
      pad: `/api/trainingen/${trainingId}`,
      methode: "PATCH",
      body: { notitie: notitieEl.value },
    });
  }, 800);
});

window.addEventListener("wachtrij-fout", (e) => {
  foutEl.textContent = `Niet opgeslagen: ${e.detail.bericht}`;
});

// ---------- Wisselen ----------

/** Wisselen moet direct naar de server: het voorstel en "vorige keer" horen bij de nieuwe oefening. */
async function wissel(o, oefeningId) {
  foutEl.textContent = "";
  try {
    detail = await api(`/api/trainingen/${trainingId}/oefeningen/${o.id}/wissel`, {
      methode: "PATCH",
      body: { oefeningId }, // terug naar de oefening uit het schema herkent de server zelf
    });
    pasWachtrijToe();
    wisselOpen.delete(o.id);
    rijenPer.delete(o.id);
    teken();
    document.getElementById(`oefening-${o.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (fout) {
    foutEl.textContent = foutTekst(fout);
  }
}

// ---------- Rusttimer ----------
// Start na elke opgeslagen set met de rusttijd van die oefening. Rekent met een eindtijd, zodat
// hij klopt als je telefoon even op slot gaat. Trillen kan niet op een iPhone (Safari ondersteunt
// dat niet); daar klinkt een kort signaal.

const rustEl = document.createElement("div");
rustEl.className = "rusttimer";
rustEl.hidden = true;
rustEl.setAttribute("role", "timer");
rustEl.innerHTML = `
  <span class="rust-tekst"><span class="rust-label"></span><span class="rust-tijd"></span></span>
  <button type="button" class="secondary" data-rust="erbij">+30 s</button>
  <button type="button" data-rust="stop">Stop</button>`;
document.body.append(rustEl);

let rust = null;
let geluid = null;

function startRust(o, seconden = o.rustSeconden) {
  if (!seconden) return;
  // Het geluid moet tijdens een tik worden klaargezet, anders blijft het op iOS stil.
  try {
    geluid ??= new AudioContext();
    geluid.resume();
  } catch {
    geluid = null;
  }
  clearInterval(rust?.interval);
  rust = { eind: Date.now() + seconden * 1000, naam: o.naam, klaar: false };
  rust.interval = setInterval(tekenRust, 250);
  tekenRust();
}

function stopRust() {
  clearInterval(rust?.interval);
  rust = null;
  rustEl.hidden = true;
}

function signaal() {
  navigator.vibrate?.([200, 100, 200]);
  if (!geluid) return;
  for (const start of [0, 0.25]) {
    const toon = geluid.createOscillator();
    const volume = geluid.createGain();
    toon.frequency.value = 880;
    volume.gain.value = 0.15;
    toon.connect(volume).connect(geluid.destination);
    toon.start(geluid.currentTime + start);
    toon.stop(geluid.currentTime + start + 0.15);
  }
}

function tekenRust() {
  if (!rust) return;
  const over = Math.ceil((rust.eind - Date.now()) / 1000);
  if (over <= 0 && !rust.klaar) {
    rust.klaar = true;
    signaal();
  }
  if (over <= -30) {
    stopRust(); // na een halve minuut "klaar" vanzelf weg
    return;
  }
  rustEl.hidden = false;
  rustEl.classList.toggle("klaar", over <= 0);
  rustEl.querySelector(".rust-label").textContent = over > 0 ? `Rust · ${rust.naam}` : "Tijd voor je volgende set";
  rustEl.querySelector(".rust-tijd").textContent = over > 0 ? minSec(over) : "";
  rustEl.querySelector('[data-rust="erbij"]').hidden = over <= 0;
  rustEl.querySelector('[data-rust="stop"]').textContent = over > 0 ? "Stop" : "OK";
}

rustEl.addEventListener("click", (e) => {
  const knop = e.target.closest("[data-rust]");
  if (!knop || !rust) return;
  if (knop.dataset.rust === "erbij") {
    rust.eind += 30000;
    tekenRust();
  } else {
    stopRust();
  }
});

// ---------- Afronden, heropenen, verwijderen ----------

afrondenKnop.addEventListener("click", async () => {
  foutEl.textContent = "";
  const nietOpgeslagen = [...rijenPer.values()].flat().filter((r) => r.aangeraakt && !r.opgeslagen).length;
  if (nietOpgeslagen && !confirm(`${nietOpgeslagen} set(s) heb je aangepast maar niet opgeslagen. Toch afronden?`)) return;

  afrondenKnop.disabled = true;
  clearTimeout(notitieTimer);
  // Eerst alles wat nog in de wachtrij staat, zodat de server de hele training kent.
  await verwerkWachtrij();
  if (leesWachtrij().length > 0) {
    verstuurViaWachtrij({ sleutel: `afronden:${trainingId}`, pad: `/api/trainingen/${trainingId}/afronden`, methode: "POST" });
    foutEl.textContent = "Geen verbinding: de training wordt afgerond zodra er weer bereik is.";
    afrondenKnop.disabled = false;
    return;
  }
  try {
    detail = await api(`/api/trainingen/${trainingId}/afronden`, { methode: "POST" });
    teken();
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (fout) {
    foutEl.textContent = foutTekst(fout);
  } finally {
    afrondenKnop.disabled = false;
  }
});

document.getElementById("heropenen").addEventListener("click", async () => {
  try {
    await api(`/api/trainingen/${trainingId}/heropenen`, { methode: "POST" });
    await laad();
  } catch (fout) {
    foutEl.textContent = fout.status === 409 ? "Er is al een andere training bezig." : foutTekst(fout);
  }
});

document.getElementById("verwijderen").addEventListener("click", async () => {
  if (!confirm("Deze training en alle sets definitief verwijderen?")) return;
  try {
    await api(`/api/trainingen/${trainingId}`, { methode: "DELETE" });
    window.location.href = "/";
  } catch (fout) {
    foutEl.textContent = foutTekst(fout);
  }
});

// ---------- Laden en tekenen ----------

function tekenTeller() {
  const gelogd = [...rijenPer.values()].flat().filter((r) => r.opgeslagen).length;
  const gepland = detail.oefeningen.reduce((som, o) => som + o.aantalSets, 0);
  document.getElementById("ondertitel").textContent = `${datumKort(detail.training.datum)} · ${gelogd} van ${gepland} sets`;
}

/** Sets die nog in de offline-wachtrij staan, alvast tonen alsof ze bewaard zijn. */
function pasWachtrijToe() {
  for (const item of leesWachtrij()) {
    const [soort, toId, nummer] = item.sleutel.split(":");
    if (soort !== "set") continue;
    const o = detail.oefeningen.find((x) => x.id === toId);
    if (!o) continue;
    o.sets = o.sets.filter((s) => s.nummer !== Number(nummer));
    if (item.methode === "PUT") {
      // Uit de wachtrij van een oudere versie kan nog "kniepijn" komen: dat is pijn in de knie.
      const { kniepijn, ...body } = item.body;
      const oud = kniepijn === undefined ? {} : { pijn: kniepijn, pijnPlek: kniepijn === null ? null : "knie" };
      o.sets.push({ nummer: Number(nummer), pijn: null, pijnPlek: null, ...oud, ...body });
    }
    o.sets.sort((a, b) => a.nummer - b.nummer);
  }
  const notitie = leesWachtrij().find((i) => i.sleutel === `notitie:${trainingId}`);
  if (notitie) detail.training.notitie = notitie.body.notitie;
}

const BLOK_NAMEN = { opbouw: "Opbouw", volume: "Volume", intensivering: "Intensivering", piek: "Piek", deload: "Deload" };
const BLOK_UITLEG = {
  opbouw: "Zelfde sets en reps, één rep meer over.",
  volume: "Eén set extra per oefening.",
  intensivering: "Basisoefeningen minder reps, meer gewicht.",
  piek: "Basisoefeningen 2–4 reps, een set minder.",
  deload: "Halve sets, zelfde gewicht.",
};

/** Introfase, deload, lichte dag of blok, en het opwarmen, bovenaan de training. */
function tekenFase(training, afgerond) {
  const paneel = document.getElementById("fase-paneel");
  const delen = [];
  if (training.fase === "intro") {
    delen.push(`<p><strong>Introfase · week ${training.week}.</strong> Minder sets en ruim reps over, zodat je pezen en gewrichten kunnen wennen. <a class="waarom" href="/wetenschap.html#introfase">Waarom?</a></p>`);
  }
  if (training.fase === "deload") {
    delen.push('<p><strong>Deloadweek.</strong> Halve sets, zelfde gewicht. Herstellen hoort bij trainen. <a class="waarom" href="/wetenschap.html#deload">Waarom?</a></p>');
  }
  if (training.fase === "licht") {
    delen.push('<p><strong>Lichte dag.</strong> Eén set minder en een rep meer over, alleen voor vandaag. Telt niet mee voor je progressie. <a class="waarom" href="/wetenschap.html#slim-herstel">Waarom?</a></p>');
  }
  if (training.blok && BLOK_NAMEN[training.blok]) {
    delen.push(`<p><strong>Blok: ${BLOK_NAMEN[training.blok]}.</strong> ${BLOK_UITLEG[training.blok]} <a class="waarom" href="/wetenschap.html#periodisering">Waarom?</a></p>`);
  }
  if (training.opwarmen && !afgerond) delen.push(`<p><strong>Opwarmen:</strong> ${escapeHtml(training.opwarmen)}</p>`);
  paneel.innerHTML = delen.join("");
  paneel.hidden = delen.length === 0;
  paneel.classList.toggle("fase-deload", training.fase === "deload");
}

function teken() {
  const { training, oefeningen } = detail;
  const afgerond = training.status === "afgerond";
  document.title = `${training.schemaNaam} — LuzeX RSLNT`;
  document.getElementById("kicker").textContent = `${afgerond ? "Afgerond" : "Bezig"} · Training ${training.schemaCode}`;
  document.getElementById("kop").textContent = training.schemaNaam;
  tekenFase(training, afgerond);

  // Rijen alleen opnieuw opbouwen bij het laden, niet na afronden: dan blijft wat er staat staan.
  for (const o of oefeningen) if (!rijenPer.has(o.id)) rijenPer.set(o.id, maakRijen(o));
  for (const o of oefeningen) if (!ingeklapt.has(o.id)) klapDichtAlsKlaar(o);
  oefeningenEl.innerHTML = oefeningen.map((o, i) => oefeningHtml(o, i)).join("");
  if (!detail.pro) {
    toonProSlot(
      document.getElementById("pro-slot"),
      "Meer uit je training",
      "Je voorstel, de pijnregel, opwarmsets en de schijvencalculator zijn gratis. Pro voegt toe:",
      ["bijsturen", "technieken", "regels", "advies"],
    );
  }
  tekenTeller();

  const vooruitblik = document.getElementById("vooruitblik");
  vooruitblik.hidden = !afgerond;
  if (afgerond) {
    const gedaan = oefeningen.filter((o) => o.volgendeKeer.actie !== "eerste_keer");
    const rij = (o) => `
      <li>
        <a class="lijst-rij" href="#oefening-${o.id}">
          <span><strong>${escapeHtml(o.naam)}</strong><br /><span class="lijst-meta">${escapeHtml(o.volgendeKeer.reden)}</span></span>
          <span class="voorstel-waarde kleur-${o.volgendeKeer.actie}">${voorstelWaarde(o.volgendeKeer)}</span>
        </a>
      </li>`;
    document.getElementById("vooruitblik-lijst").innerHTML = gedaan.length
      ? gedaan.map(rij).join("")
      : '<li class="lijst-meta">Nog niets gelogd in deze training.</li>';
  }

  // Na afloop: de training als FIT-bestand voor Garmin Connect (alleen als er iets gelogd is).
  document.getElementById("export-paneel").hidden = !(afgerond && oefeningen.some((o) => o.sets.length > 0));
  document.getElementById("fit-download").href = `/api/trainingen/${encodeURIComponent(trainingId)}/fit`;

  document.getElementById("notitie-paneel").hidden = false;
  if (document.activeElement !== notitieEl) notitieEl.value = training.notitie;
  afrondenKnop.hidden = afgerond;
  document.getElementById("beheer").hidden = false;
  document.getElementById("heropenen").hidden = !afgerond;
}

async function laad() {
  if (!trainingId) {
    window.location.href = "/";
    return;
  }
  await vereisSessie();
  try {
    detail = await api(`/api/trainingen/${trainingId}`);
    pasWachtrijToe();
    rijenPer.clear();
    ingeklapt.clear();
    zelfOpen.clear();
    teken();
  } catch (fout) {
    document.getElementById("kop").textContent = fout.status === 404 ? "Training niet gevonden" : "Kon de training niet laden";
    foutEl.textContent = fout.status === 404 ? "" : foutTekst(fout);
  }
}

laad();

// ---------- Samen trainen: hoe ver de anderen zijn ----------

// achtergrond: de herhaalde ophaalactie telt niet als activiteit (zie api() in common.js).
async function tekenSamen({ achtergrond = false } = {}) {
  const paneel = document.getElementById("samen-paneel");
  let s;
  try {
    s = await api(`/api/samen/training/${encodeURIComponent(trainingId)}`, { achtergrond });
  } catch {
    paneel.hidden = true;
    return false;
  }
  const anderen = s.deelnemers.filter((d) => !d.ikzelf);
  const regel = (d) => {
    const wat = d.status === "klaar" ? "klaar ✓" : d.status === "wacht" ? "nog niet begonnen" : `${d.nu ? `${escapeHtml(d.nu)} · ` : ""}${d.setsGedaan}/${d.setsTotaal}`;
    return `<li><strong>${escapeHtml(d.naam)}</strong> <span class="lijst-meta">${wat}</span></li>`;
  };
  paneel.innerHTML = `
    <div class="panel-kop"><h2>Samen</h2><a class="text-link" href="/samen.html?code=${encodeURIComponent(s.code)}">Code ${escapeHtml(s.code)}</a></div>
    ${anderen.length ? `<ul class="samen-kort">${anderen.map(regel).join("")}</ul>` : '<p class="lijst-meta">Nog niemand anders. Deel de code.</p>'}`;
  paneel.hidden = false;
  return true;
}

tekenSamen().then((samen) => {
  if (!samen) return;
  setInterval(() => {
    if (document.visibilityState === "visible") tekenSamen({ achtergrond: true });
  }, 15000);
});
