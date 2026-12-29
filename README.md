# LuzeX RSLNT

Persoonlijke trainings- en herstel-app: je programma (nu Benen / Push / Pull) loggen in de
sportschool, met een voorstel voor de volgende keer (dubbele progressie, met pijn als
vangrail), een gezondheidsmenu, een voortgangsdashboard, een herstelcheck, een
oefeningenbibliotheek, een schema op maat en een Wetenschap-pagina die per regel en formule
laat zien waar die vandaan komt.
Iedereen maakt zelf een gratis account (met bevestigingsmail); ieders gegevens zijn alleen voor
die persoon. Gemaakt voor de iPhone (op het beginscherm als app).

Dezelfde stack en huisstijl als ACCRD en CMMNTY, maar **volledig los** daarvan: eigen database,
eigen deployment, eigen geheimen.

| Onderdeel   | Keuze (gelijk aan ACCRD en CMMNTY) |
|-------------|------------------------------------|
| Backend     | Node 22, Fastify 5, TypeScript |
| Database    | PostgreSQL 16 via Prisma 5 |
| Frontend    | Losse HTML/CSS/JS, geserveerd door dezelfde server (geen build-stap) |
| Inloggen    | E-mail + wachtwoord (Argon2id), sessie in een httpOnly-cookie, uitgelogd na 15 minuten zonder activiteit |
| Mail        | SMTP via nodemailer, Mailgun (EU), SendGrid of Resend |
| Betalen     | Stripe (Checkout + Billing Portal, gehost door Stripe — geen Stripe.js) |
| Hosting     | Render (Blueprint in `render.yaml`), regio Frankfurt |

## Fases

| Fase | Wat | Status |
|------|-----|--------|
| 1 | Loggen en progressie: sets, vorige keer, voorstel, lichaamsgewicht | **gebouwd** |
| 1b | Programma's als JSON, A/B/C-rotatie, introfase, deload, stagnatieregel, doel-RIR, rusttimer, wisselen, Wetenschap-pagina | **gebouwd** |
| 2 | Gezondheidsmenu (lengte, vet%, BMI, FFMI, calorie- en eiwitdoel, tempo en doeldatum), dashboard (gewicht vs. doeltempo, e1RM, sets per spiergroep, volle trainingen), herstelcheck | **gebouwd** |
| 3 | Oefeningenbibliotheek (876 oefeningen, publiek domein) en personalisatiemenu met schemavoorstel | **gebouwd** |
| 4 | Accounts: portaal, registreren met bevestigingsmail, wachtwoord vergeten, alle data per persoon, privacyverklaring, gegevens downloaden en account verwijderen | **gebouwd** |
| 4b | Pro-paywall via Stripe. Schema op maat en bibliotheek zijn sinds november 2026 gratis | **gebouwd** |
| 4d | Pro voor gevorderden: krachtanalyse, volumezones, krachtniveau, bijsturen per set, progressieregels, technieken, blokken, advies voor vandaag en lichte dag, duurtraining, pijnlogboek, CSV en leeslinks. Gratis erbij: opwarmsets en schijvencalculator | **gebouwd** |
| — | Garmin-koppeling (synchroniseren) | geschrapt |
| 4c | Export naar Garmin: elke afgeronde training als FIT-bestand (krachttraining) | **gebouwd** |
| 5 | AI-coach: Claude past het voorstel aan binnen vaste opties | — |

Een fase begint pas als de vorige in de sportschool werkt.

## Wat zit erin

- **Portaal** (`/welkom.html`) — wat RSLNT is, met "Account maken" en "Inloggen". Wie niet is
  ingelogd en de app opent, komt hier.
- **Accounts** — registreren met naam, e-mail, wachtwoord en uitdrukkelijke toestemming voor
  gezondheidsgegevens; bevestigen via een mail (daarna meteen ingelogd en naar de start);
  inloggen met vergrendeling na vijf missers; wachtwoord vergeten via een resetmail (andere
  sessies vervallen). Niet bevestigde accounts verdwijnen na 7 dagen.
- **Start** (nieuw account) — geslacht, geboortedatum, lengte en gewicht, daarna je schema:
  gratis het **standaardschema** (per spiergroep: 2× boven en onder, 3× of 4× zoals "Borst en triceps", "Rug en biceps", "Benen"; sportschool, 60 minuten,
  beginnersvriendelijk), of het schema op maat. Via Schema → Standaardschema kies je later
  een ander aantal dagen (`POST /api/standaardschema`, programma "standaard").
- **Account** — naam en wachtwoord wijzigen, al je gegevens downloaden (JSON), uitloggen (wist
  ook de offline-kopieën op de telefoon) en je account met alles verwijderen.
- **Beheer** (`/beheer.html`, alleen het eigenaarsaccount) — hoeveel mensen zich hebben
  aangemeld, hoeveel daarvan hun e-mailadres bevestigd hebben, hoeveel Pro hebben (betaald of
  via Kruisproduct-Pro) en de laatste 50 aanmeldingen. `GET /api/admin/overzicht`, met
  `requireAdmin` erachter — niet alleen een verborgen link, de server weigert het ook voor
  iedereen met rol `lid`.
- **Privacy** (`/privacy.html`) — wat we bewaren, waarom, waar en je rechten. Contact:
  info@luzex.nl.

- **Vandaag** — welke training aan de beurt is (A → B → C → A …, los van de weekdag), de duur,
  de fase van je programma (introfase, deload, week), een rustdag-advies, gewicht invoeren met
  7-daags gemiddelde, recente trainingen. Knop "Ik heb een deload nodig".
- **Je week** (`/week.html`, gratis) — per dag welke training (of rust) en hoe laat. Een nieuw
  actief programma wordt meteen over de week verdeeld (2× ma/do, 3× ma/wo/vr, 4× ma/di/do/vr …,
  `planning.ts`); daarna pas je het aan. Vandaag volgt de planning: de training van vandaag, of
  "rust" met de volgende geplande dag (en toch trainen kan). Al eerder in de week gedaan? Dan
  schuift het door naar de eerstvolgende die nog open staat. Zonder planning blijft de rotatie
  A → B → C. **Agenda-abonnement**: een geheime webcal-link (`GET /api/agenda/<token>.ics`, alleen
  de hash in de database, route niet gelogd) met elke geplande dag als wekelijks terugkerende
  afspraak met de oefeningen erin, in Nederlandse tijd. Werkt in Apple Agenda, Google Agenda en
  Outlook; nieuwe link of stoppen maakt de oude meteen ongeldig (`agenda.ts`).
- **Samen trainen** (`/samen.html`, gratis) — één keer samen dezelfde training. Wie uitnodigt
  kiest een training uit het eigen schema en deelt een code van 6 tekens of een link (12 uur
  geldig, tot 6 mensen). Wie meedoet krijgt die oefeningen als training in het eigen account
  (gekoppeld aan de eigen oefeningen, dus eigen geschiedenis en voorstellen), via een verborgen
  programma "samen" dat niet in de rotatie of de lijst staat. Onderweg zie je van elkaar alleen
  voornaam, huidige oefening en sets klaar. Routes: `POST /api/samen`, `GET /api/samen/:code`,
  `POST /api/samen/:code/doe-mee`, `POST /api/samen/:code/start`, `DELETE /api/samen/:code`,
  `GET /api/samen/actief`, `GET /api/samen/training/:id` (`routes/samen.ts`).
- **Duurschema** (`/duurschema.html`, gratis) — hardlopen, fietsen of zwemmen naast je
  krachttraining, met als doel conditie, een afstand (5/10 km, halve marathon; 50/100 km;
  500/1000/1500 m) of afvallen ondersteunen, 2–4× per week. `duurschema.ts` (pure logica): ~80%
  rustig, hoogstens 1 harde training per week (beginners eerst alleen rustig), +10% per week, elke
  4e week −25%, taper in de laatste week, wandel-hardloop-start voor beginners. `duurData.ts` zet
  de sessies op je dagen: lang in het weekend, hard niet op of vlak vóór een benendag. Zichtbaar op
  Vandaag (met "Gedaan" → een duurtraining), Je week en in het agenda-abonnement (losse afspraken
  voor 8 weken). Routes: `GET/PUT/DELETE /api/duurschema`, `POST /api/duurschema/voorstel`,
  `PUT /api/duurschema/dagen`, `POST /api/duurschema/gedaan`.
- **Training** — per oefening: doel (sets × reps, RIR, rusttijd), techniek-cue, wat je vorige keer
  deed, het voorstel met de reden en een link naar de onderbouwing. Per set gewicht, reps, RIR
  (0–4) en optioneel **pijn** (knop "Pijn?": 0–10 en waar, zoals knie of schouder). Na elke
  set loopt de **rusttimer** (met +30 s).
  **Wisselen** naar een alternatief uit je programma als een machine bezet is. Opwarmen bovenaan.
  Na het afronden: het voorstel voor de volgende keer en **Naar Garmin Connect**.
- **Export naar Garmin** — na het afronden download je de training als FIT-bestand
  (`GET /api/trainingen/:id/fit`), een krachttraining met per set reps, gewicht en de oefening in
  Garmins eigen indeling (categorie + naam, tabel in `backend/src/fitExport.ts`; buiten de
  basislijst op beweging of spiergroep). Importeren gaat in Garmin Connect in de browser
  (Gegevens importeren); de app kan dat niet. Tijden komen uit het moment van opslaan van elke
  set; is dat onbruikbaar (alles achteraf ingevuld), dan een reconstructie met de rusttijden uit
  het schema. Geschreven met Garmins officiële FIT SDK (`@garmin/fitsdk`, FIT Protocol License).
  Geen koppeling met een Garmin-account: er gaat niets van RSLNT naar Garmin tenzij je het
  bestand zelf importeert.
- **Herstelcheck** (op Vandaag) — slaap, energie, spierpijn en pijntjes (1–5, vanaf 2 optioneel
  waar) vóór je training.
  Geen totaalscore: vier losse signalen naast je eigen gemiddelde. Twee keer in de laatste drie
  checks twee of meer "let op" → voorstel om een deload te overwegen.
- **Lichaam** — gemiddeld gewicht en je tempo (kg/week, lijn door 4 weken wegingen) naast je
  doeltempo, met bijsturing in kcal en een datum voor je doelgewicht. BMI, taille/lengte,
  vetpercentage (zelf ingevuld of geschat uit taille en nek), vetvrije massa en FFMI. Rust- en
  dagelijks verbruik, calorieën om aan te komen (+5–15%) en eiwit (1,6–2,2 g/kg). Metingen
  (vet%, taille, nek, heup, arm, borst, dij) en je profiel (lengte, geboortedatum, geslacht,
  activiteit, doelgewicht, doeltempo). Doel en tempo komen uit je programma tenzij je ze zelf
  instelt. Alle wegingen staan op een eigen pagina (`/gewicht.html`).
- **Voortgang** — per 4 weken tot 1 jaar: gewicht met 7-daags gemiddelde naast een doeltempoband,
  sets per spiergroep (fractioneel, met een lijn bij 10): je laatste 7 dagen als staaf, zodat
  elke training meteen zichtbaar is, met je gemiddelde per week daarvoor als streepje;
  trainingen die voor één spier boven ~11 sets uitkomen, geschatte 1RM per oefening (opent op
  wat je het laatst deed) en records. Grafieken zijn eigen SVG
  (geen bibliotheek), met tooltip, tabelweergave en een eigen donkere modus.
- **Schema** — de trainingen van het actieve programma aanpassen (oefeningen, volgorde, sets,
  min. sets, rep-range, RIR, rust, superset, cue). Oefeningen toevoegen met gewichtsstap en
  per kant. **Programma's** inladen als JSON (eerst gecontroleerd), activeren en terug
  downloaden.
- **Oefeningen** (via Schema, gratis) — 876 oefeningen uit Free Exercise DB met foto's en uitleg
  (Engels), zoeken ook in het Nederlands ("bankdrukken", "kuit"), filters op spiergroep,
  materiaal en beweging. Per oefening: spieren, materiaal, cue, favoriet of
  "niet voor mij", toevoegen aan een training en vergelijkbare oefeningen. In een training en in
  de schema-editor staat bij elke gekoppelde oefening een link naar de uitleg.
- **Schema op maat** (via Schema, gratis) — doel, ervaring, dagen per week, minuten per
  training, materiaal, klachten (knie, schouder, onderrug), extra aandacht en doelgewicht met
  datum. Je krijgt een voorstel met per training de oefeningen, sets, reps, RIR en rust, het
  weekvolume per spiergroep naast het doel, en wat er niet past. Downloaden als JSON, of inladen
  als programma "Op maat" (met of zonder activeren). Oefeningen die je al deed houden hun
  sleutel en dus hun geschiedenis. Hoe het werkt: Wetenschap → "Schema op maat".
  **Met Pro: in je eigen woorden.** Typ of spreek (microfoon van het toetsenbord) in wat je wilt;
  Claude (Anthropic, `claude-opus-5-5`) zet het om naar de keuzes hierboven, RSLNT controleert
  het antwoord in code en zet het in het formulier. Niets wordt opgeslagen. Wat niet in de opties
  past, zie je apart. Nodig op Render: `ANTHROPIC_API_KEY`; zonder sleutel meldt de app dat het
  even niet kan. Zie `backend/src/wensVertalen.ts`.
- **Opwarmsets en schijven** (gratis, in de training) — bij basisoefeningen en de eerste
  oefening een opbouw naar het voorgestelde gewicht (`backend/src/opwarmen.ts`); bij een stang
  welke schijven er per kant op moeten (`frontend/schijven.js`, stang 20/15/10 kg).
- **Pro** (`/pro.html`, €5 per maand) — verdieping voor wie serieuzer traint, zonder iets van de
  gratis basis af te halen. Zonder Pro staat op elke plek waar Pro iets toevoegt een Pro-plek
  (gestreepte rand) met wat het is; de teksten staan op één plek (`PRO_ONDERDELEN` in
  `common.js`). Alles achter `vereistPro` (`backend/src/routes/pro.ts`):
  - **Krachtanalyse** (Voortgang): trend over 8 weken in kg/week en %/maand, voorspelling over 4
    en 8 weken, records per aantal reps, richtgewichten voor 3–15 reps, krachtniveau voor squat,
    bankdrukken, deadlift (ook trap bar) en overhead press (`analyse.ts`).
  - **Volume in zones** (Voortgang): sets per spiergroep in 8 blokken van 7 dagen, zone
    (weinig/matig/productief/hoog) en richting.
  - **Bijsturen per set** (training): na elke set met RIR het gewicht voor je volgende set
    (`autoregulatie.ts`), nooit meer dan één stap omhoog.
  - **Progressieregel per oefening** (schema-editor): dubbel, lineair, op gevoel (RIR) of vast
    (`progressie.ts`). Pijnregel en max. één stap gelden altijd.
  - **Technieken** (schema-editor, training): dropset, myo-reps of rest-pause na de laatste set
    (`TrainingSet.soort`); half in je volume, niet voor progressie of e1RM.
  - **Blokken** (`/blokken.html`): een plan Kracht (9 weken) of Spiermassa (7 weken) op het
    actieve programma (`Programma.periodisering`, `periodisering.ts`); elke training legt haar
    blok vast (`Training.blok`).
  - **Advies voor vandaag** (Vandaag): gewoon trainen, een lichte dag (`Training.fase` "licht":
    een set minder, een rep meer over) of een deloadweek, met de redenen (`belasting.ts`).
  - **Duurtraining** (`/duur.html`): hardlopen, fietsen … met een melding als een zware benendag
    en een harde duurtraining te dicht op elkaar vallen (`hybride.ts`).
  - **Pijnlogboek** (`/pijn.html`): pijn per plek per week, bij welke oefeningen, en notities die je
    op hersteld zet in plaats van verwijdert (`pijnlogboek.ts`).
  - **Exporteren en delen** (`/delen.html`): alle sets en duurtrainingen als CSV (puntkomma,
    decimale komma, BOM) en leeslinks voor je trainer of fysio (`/gedeeld.html#token`, 7/30/90
    dagen, intrekbaar, alleen de hash in de database, werkt niet meer zonder Pro).
  Upgraden gaat via Stripe Checkout, je abonnement beheren via de Billing Portal, allebei een
  redirect naar een door Stripe gehoste pagina; er draait geen Stripe.js in RSLNT zelf.
  `PRO_IN_VERKOOP` in `pro.js` zet de upgradeknop en de ACCRD-claim aan of uit. Het
  eigenaarsaccount (seed, rol admin)
  is altijd Pro, zonder dat daar een abonnement voor loopt. Zie `backend/src/entitlementsPro.ts`.
  **Kruisproduct-Pro:** met een actief, betalend ACCRD-account claim je gratis Pro (Koppel met
  ACCRD, of KvK-nummer plus koppelcode) — een dagelijkse cron controleert dit opnieuw, zonder
  ooit een betaald Stripe-abonnement aan te raken. Zie `backend/src/luzexKruisproduct.ts` en
  hub/CLAUDE.md, "Kruisproduct-Pro".
- **Wetenschap** — per regel: wat het onderzoek zegt, wat RSLNT ermee doet, hoe zeker het is
  (meta-analyse, studie, consensus, preprint, praktijkregel) en de bron. Openbaar leesbaar.
- **Offline** — valt het bereik weg, dan blijven opgeslagen sets op de telefoon staan en gaan
  ze vanzelf door zodra er weer verbinding is. Pagina's die je al open had blijven werken.

## Programma's

Een programma is een JSON-bestand met `schema_version: 1`: zie
`backend/programmas/benen-push-pull.json` (het meegeleverde programma) en de uitleg op de
Wetenschap-pagina onder "Het programmabestand". De seed laadt dit bestand bij de eerste start in
en maakt het actief. Daarna beheer je programma's in de app.

- Zelfde `program.id` opnieuw inladen = bijwerken; oefeningen met hetzelfde `id` houden hun
  geschiedenis.
- Activeren begint het programma opnieuw bij week 1 (met de introfase).
- Regels uit het bestand die RSLNT anders of (nog) niet uitvoert, komen als waarschuwing terug.
  De pijnregel is altijd de afgesproken regel hieronder (`knee_rule` of `pain_rule` in het
  bestand geeft alleen een waarschuwing).

## De regels

In `backend/src/progressie.ts` en `backend/src/fase.ts`, pure functies met unittests. De
formules van het gezondheidsmenu en dashboard staan in `lichaam.ts`, `voortgang.ts` en
`herstel.ts`, de schemagenerator in `generator.ts` (met de basislijst in `catalogus.ts`), met
de bronnen op de Wetenschap-pagina. Per
oefening, op basis van de vorige keer(en) dat je die oefening deed:

1. **Pijn gaat voor alles**, bij elke oefening waarbij je pijn meldt (waar die ook zit; de plek
   staat in de reden). Hoogste pijn vorige keer **≥ 4**, of **stijgend** (≥ 2 punten hoger dan
   de keer daarvoor, of drie trainingen op rij hoger) → **10% terug**, naar beneden afgerond op
   de gewichtsstap, minimaal één stap.
2. **Deloadweek** → zelfde gewicht, halve sets (naar boven afgerond). Automatisch elke 8e week
   van het programma, of op verzoek voor 7 dagen.
3. **Stagnatie**: twee trainingen op rij meer dan de helft van de sets onder de onderkant van de
   range → 10% terug en opnieuw opbouwen.
4. **Alle sets op de bovenkant van de range** (minstens het geplande minimum) **met minstens de
   doel-RIR over** → **één kleinste stap omhoog**. Nooit meer dan één stap per training.
5. **Anders** → zelfde gewicht.

- **Introfase**: de eerste 2 weken van een programma 2 sets per oefening en RIR 3.
- Werkgewicht bij wisselende gewichten: het laagste.
- De rep-range van nú telt; aantal sets en doel-RIR komen van de dag zelf (intro/deload).
- Deloadtrainingen tellen niet mee voor stagnatie en progressie, wel voor de pijnregel.
- Niet ingevulde RIR of pijn is onbekend, niet 0.
- Pijnplekken staan in `backend/src/pijn.ts` (en dezelfde lijst in `frontend/common.js`). Oude
  kniepijn is bij de migratie pijn met plek "knie" geworden; de API neemt `kniepijn` van een
  oudere app-versie nog aan als pijn in de knie.
- Zonder gewichtsstap (dead bug): alle sets op de bovenkant → "moeilijkere variant".
- Eerste keer: geen voorstel, je kiest zelf.

## Oefeningenbibliotheek bijwerken

`backend/data/bibliotheek.json` is een omgezette, vastgepinde versie van
[Free Exercise DB](https://github.com/yuhonas/free-exercise-db) (publiek domein, licentie in
`backend/data/bibliotheek-LICENSE.md`). Alleen nodig als je de bron wilt bijwerken: zet de nieuwe
commit in `BRON_COMMIT` (`backend/src/bibliotheekOmzetten.ts`), en dan

```bash
curl -o /tmp/fedb.json https://raw.githubusercontent.com/yuhonas/free-exercise-db/<commit>/dist/exercises.json
cd backend && npm run bibliotheek -- /tmp/fedb.json && npm test
```

## Lokaal draaien

```bash
docker compose up -d                  # PostgreSQL 16 (of gebruik een eigen Postgres)
cd backend
cp .env.example .env
npm install
npx prisma migrate deploy
npm run seed                          # ik@luzex.local / wijzig-dit-meteen + Benen / Push / Pull
npm run dev                           # http://localhost:4200
```

## Tests

```bash
cd backend
npm run typecheck
npm test                              # unit tests
# Plus integratietests (maken de tabellen leeg — gebruik een aparte database!):
TEST_DATABASE_URL=postgresql://…/rslnt_test npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://…/rslnt_test npm test
```

GitHub Actions draait beide bij elke push (`.github/workflows/test.yml`).

## Naar Render

1. Render → **New + → Blueprint** → kies deze repository → **Apply**.
2. Vul bij het aanmaken in: `SEED_EMAIL`, `SEED_WACHTWOORD` (minimaal 10 tekens) en `SEED_NAAM`.
   Dat is het eigenaarsaccount (admin), met Benen / Push / Pull; het wachtwoord wijzig je daarna
   in de app onder *Account*. Verder `APP_URL` (bijv. `https://rslnt.luzex.nl`), de
   `SMTP_*`-waarden hieronder en de `STRIPE_*`-waarden voor Pro.
3. Eigen domein: in Render *Settings → Custom Domains* `rslnt.luzex.nl` toevoegen en bij Vimexx
   een CNAME `rslnt` → `luzex-rslnt.onrender.com.` aanmaken.
4. Op de iPhone: open het adres in Safari → deelknop → **Zet op beginscherm**, en log daar één
   keer in (de app op het beginscherm heeft eigen cookies).

Render bouwt bij elke push naar `main` automatisch opnieuw.

### Mail (Mailgun, SendGrid of Resend)

Zonder `SMTP_HOST` worden mails alleen in de log gezet en kan niemand zijn account bevestigen —
de bevestigingsmail bij registreren gaat hier al via (`verstuurBevestigingsmail` in
`src/routes/auth.ts`), er is geen code nodig, alleen deze omgevingsvariabelen.

| | Mailgun (EU) | SendGrid | Resend |
|---|---|---|---|
| `SMTP_HOST` | `smtp.eu.mailgun.org` | `smtp.sendgrid.net` | `smtp.resend.com` |
| `SMTP_PORT` | `587` | `587` | `587` |
| `SMTP_USER` | `postmaster@mg.luzex.nl` | `apikey` | `resend` |
| `SMTP_WACHTWOORD` | SMTP-wachtwoord uit Mailgun | de API-key | de API-key |
| `SMTP_AFZENDER` | `LuzeX RSLNT <rslnt@mg.luzex.nl>` | idem, geverifieerd adres | idem, geverifieerd adres |

Gebruikt CMMNTY al Mailgun, dan kun je hetzelfde domein en dezelfde gegevens gebruiken (met een
eigen afzender). Bij Resend verifieer je het afzenddomein (bijv. `mail.luzex.nl`) eerst onder
*Domains* in het Resend-dashboard — pas daarna accepteert Resend mail van dat domein. Zet
SPF/DKIM goed voor het afzenddomein, anders belandt de bevestigingsmail in spam (Resend zet de
benodigde DNS-records zelf klaar bij het toevoegen van het domein). Mailgun EU houdt de data in
de EU; Resend is Amerikaans — kies Mailgun als AVG-dataresidentie in de EU een harde eis is.

### Stripe (Pro-abonnement)

Zonder `STRIPE_GEHEIME_SLEUTEL` geven `/api/abonnement/*` 503 en blijft iedereen op "geen Pro"
staan — de rest van de app werkt gewoon door.

1. In het Stripe-dashboard (Producten) een product "RSLNT Pro" aanmaken met een terugkerende
   prijs (bedrag en periode naar keuze) → kopieer de **Price-id** (`price_…`) naar
   `STRIPE_PRIJS_ID`.
2. Onder *Developers → API keys* de **secret key** (`sk_live_…` in productie) naar
   `STRIPE_GEHEIME_SLEUTEL`.
3. Onder *Developers → Webhooks* een endpoint toevoegen: `https://rslnt.luzex.nl/api/stripe/webhook`,
   met de events `checkout.session.completed`, `customer.subscription.updated` en
   `customer.subscription.deleted`. Kopieer het **signing secret** (`whsec_…`) naar
   `STRIPE_WEBHOOK_GEHEIM`.
4. De Pro-status zelf staat nooit in een route, alleen in de webhook-handler
   (`src/routes/abonnement.ts`): zo kan een client 'm niet zelf aanzetten door een route-respons
   te vervalsen. Lokaal testen zonder een publiek adres: de Stripe CLI
   (`stripe listen --forward-to localhost:4200/api/stripe/webhook`) geeft een eigen
   `whsec_…` voor die sessie.

### Kruisproduct-Pro

`LUZEX_INTERN_SLEUTEL` moet letterlijk gelijk zijn aan die in ACCRD, SCRNN en CMMNTY —
genereer 'm één keer (bijv. `openssl rand -hex 32`) en zet dezelfde waarde in alle vier.
`ACCRD_INTERN_URL` en `SCRNN_INTERN_URL` zijn de publieke adressen van die twee producten.
Ontbreekt een van de drie waarden, dan doet RSLNT gewoon niet mee — niets gaat stuk, er wordt
alleen nooit gratis Pro toegekend via die weg.

### Kosten (Render, indicatief)

Web service *starter* ± $7 en database *basic-256mb* ± $6 per maand. Mailgun, SendGrid of
Resend: gratis tot een paar duizend mails per maand. Stripe rekent geen vaste kosten, alleen een
percentage (plus een vast bedrag) per geslaagde betaling — zie stripe.com/pricing voor het
actuele tarief. Met veel gebruikers wordt de database van 1 GB te klein; vergroten kan in
Render.
