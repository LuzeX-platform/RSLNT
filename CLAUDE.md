# CLAUDE.md — LuzeX RSLNT

Zie README.md voor wat de app doet en hoe je hem draait. Hier de afspraken voor wie code schrijft.

## Stack en structuur (bewust gelijk aan ACCRD en CMMNTY)

```
backend/            Fastify 5 + Prisma 5 + PostgreSQL 16, TypeScript (ESM, NodeNext)
  src/app.ts          bouwApp(): plugins, CSP, CSRF-Origin-check, routes, statische frontend
  src/routes/         auth (registreren, bevestigen, inloggen, wachtwoord), account (export, verwijderen),
                      schemas (+ oefeningen), programmas (import/activeren/deload),
                      trainingen (+ sets, wisselen, /api/vandaag), lichaamsgewicht,
                      lichaam (profiel, metingen, /api/lichaam), herstel, voortgang,
                      bibliotheek (zoeken, detail, favoriet, toevoegen), personalisatie (voorkeuren, voorstel),
                      admin (/api/admin/overzicht, alleen rol admin: aantal aanmeldingen, Pro)
  src/progressie.ts   pure logica: voorstel volgende keer (dubbele progressie, pijnregel, stagnatie, deload, RIR)
  src/fase.ts         pure logica: programmaweek, introfase, deload en het doel in die fase
  src/programmaImport.ts  programma-JSON (schema_version 1) valideren en inladen
  src/gewicht.ts      pure logica: 7-daags gemiddelde
  src/lichaam.ts      pure logica: BMI, taille/lengte, vet% (Navy), FFMI, BMR, verbruik, calorie- en
                      eiwitdoel, tempo (trendlijn), tempo-advies, doeldatum
  src/voortgang.ts    pure logica: e1RM (Epley + RIR), fractionele sets, weekstart, volle trainingen
  src/herstel.ts      pure logica: herstelsignalen en "deload overwegen"
  src/spieren.ts      spiergroeplabels en doelgewicht/-tempo uit de programma-JSON
  src/bibliotheekOmzetten.ts  pure vertaling Free Exercise DB → RSLNT (spieren, materiaal, patroon, knie)
  src/bibliotheekBouwen.ts    CLI: bouwt data/bibliotheek.json (npm run bibliotheek -- <exercises.json>)
  src/bibliotheek.ts  bibliotheek in het geheugen, zoeken (ook Nederlands), vergelijkbare oefeningen
  src/catalogus.ts    basislijst (84) met cues en blessurevlaggen; sleutels gelijk aan Benen / Push / Pull
  src/generator.ts    pure logica: voorkeuren → programmabestand (split per spiergroep, oefeningkeuze, sets, tijd, klachten)
  src/planning.ts     pure logica: weekplanner (standaardindeling, wat er vandaag/daarna aan de beurt is)
  src/agenda.ts       pure logica: de weekplanning als iCal-abonnement (Europe/Amsterdam, wekelijks)
  src/duurschema.ts   pure logica: duursportschema (hardlopen/fietsen/zwemmen; opbouw, 80/20, taper, dagen)
  src/duurData.ts     duurschema uit de database op je dagen, rekening houdend met benendagen; gedaan of niet
  src/trainingStart.ts  een training starten uit een schema (fase, blok, lichte dag); Vandaag en Samen
  src/routes/samen.ts   samen trainen (gratis): code/link, meedoen met een kopie in je eigen account, voortgang
  src/routes/duurschema.ts  /api/duurschema (gratis): voorstel, starten, dagen, afvinken, stoppen
  src/routes/planning.ts  /api/planning (weekplanner) en /api/agenda (abonnement; de .ics-route zonder login)
data/               bibliotheek.json (876 oefeningen, vastgepinde bron) + licentie van de bron
  src/datum.ts        kalenderdagen in Europe/Amsterdam (de server draait in UTC)
  src/mailer.ts       SMTP via nodemailer (zoals CMMNTY); zonder SMTP_HOST gelogd en in testPostvak
  src/stripe.ts       Stripe-client + de Price-id van Pro, allebei lazy uit env (null/throw zonder)
  src/entitlementsPro.ts  vereistPro() en heeftPro(): fail-closed (zie "Afspraken")
  src/routes/pro.ts   alles van Pro: /api/pro/* (analyse, vandaag, periodisering, duur, pijn, export, deellinks)
  src/routes/gedeeld.ts  POST /api/gedeeld: de leeslink, zonder login, alleen met een geldig token
  src/proData.ts      database rond Pro, gedeeld door pro.ts en gedeeld.ts
  src/opwarmen.ts     pure logica (gratis): opwarmsets naar je werkgewicht
  src/analyse.ts      pure logica (Pro): krachttrend, records per reps, richtgewichten, volumezones, krachtniveau
  src/autoregulatie.ts  pure logica (Pro): bijsturen per set op RIR
  src/periodisering.ts  pure logica (Pro): blokplan, blok op een dag, doel per blok
  src/belasting.ts    pure logica (Pro): advies voor vandaag (normaal, lichte dag, deload)
  src/hybride.ts      pure logica (Pro): duurtraining naast krachttraining
  src/pijnlogboek.ts  pure logica (Pro): pijn per plek per week
  src/luzexKruisproduct.ts  Kruisproduct-Pro v2: claimt/controleert bij ACCRD op kvk-nummer (SCRNN speelt hier geen rol meer in)
  src/routes/kruisproduct.ts  POST /api/account/kruisproduct-claim: de klant vult zelf zijn kvk-nummer in
  src/kruisproductCron.ts  dagelijkse Render-cron die Kruisproduct-Pro opnieuw controleert
  src/plugins/requireAuth.ts  sessiecookie + controle in de database (bestaat, bevestigd, sessieVersie); gid(); requireAdmin
  src/trainingData.ts database rond een training: geschiedenis ophalen, voorstel laten berekenen
  src/routes/abonnement.ts  Stripe Checkout + Billing Portal (redirects) en de webhook die pro zet
programmas/         meegeleverde programma's (JSON); de seed laadt benen-push-pull.json in
  test/               node:test via tsx; api.test.ts draait alleen met TEST_DATABASE_URL
frontend/           losse HTML + één script per pagina, geen build-stap
  styles.css          design tokens 1-op-1 uit CMMNTY/ACCRD + RSLNT-componenten
  common.js           balk, tabbalk (Vandaag, Lichaam, Voortgang, Schema, Wetenschap), api(),
                      sessie, offline-wachtrij, 402 PRO_VEREIST → /pro.html — door elke pagina geladen
  grafiek.js          SVG-grafieken zonder bibliotheek: tijdGrafiek (punten, lijn, band) en staafGrafiek
                      (met referentielijn of een doel per rij)
  bibliotheek.js      lijst (filters in de URL) en detail (?id=) van de oefeningenbibliotheek, gratis
  personaliseren.js   schema op maat: voorkeuren, voorstel, inladen via /api/programmas/import, gratis
  pro.js              wat Pro is (PRO_ONDERDELEN uit common.js), upgraden en abonnement beheren
  schijven.js         schijvencalculator (gratis); ook in node te laden voor de test
  duur.js, pijn.js, delen.js, blokken.js  Pro-pagina's; zonder Pro tonen ze een Pro-plek
  gedeeld.js          de leeslink voor een trainer of fysio (openbaar, noindex)
  beheer.js           alleen rol admin: aantal aanmeldingen, bevestigd, Pro en de laatste 50
  sw.js               service worker: netwerk eerst, cache als terugval
  wetenschap.html     openbare pagina: per regel het onderzoek, de zekerheid en de bron
  welkom.html         openbaar portaal; auth.js voor inloggen/registreren/bevestigen/wachtwoord-pagina's
  privacy.html        privacyverklaring (openbaar); start.html/js: eerste stap voor een nieuw account
```

## Afspraken

- **Nederlands** in UI, code-identifiers en commentaar, zoals in ACCRD en CMMNTY.
- **Geen inline scripts of event handlers** in HTML: de CSP staat alleen `script-src 'self'` toe.
- **Huisstijl**: tokens niet herdefiniëren. Wijzig je er één, doe het dan ook in ACCRD en CMMNTY.
- **Alles per account.** Elke rij trainings- of gezondheidsdata heeft een `gebruikerId` (direct, of
  via programma/training). **Elke query filtert erop**: `gid(request)` achter `requireIngelogd`,
  en zoek nooit op alleen een id (`findFirst({ where: { id, gebruikerId } })`, niet `findUnique`).
  Sleutels en namen van oefeningen zijn uniek per account. De isolatietest in api.test.ts
  ("twee accounts") hoort elke nieuwe route te dekken; account B is daar met opzet `pro: true`
  gezet (direct in de database), zodat die test isolatie test en niet toevallig de paywall.
- **Pro is fail-closed**, in tegenstelling tot ACCRD's entitlements.ts dat bewust fail-open is.
  `vereistPro()` (entitlementsPro.ts) laat alleen door bij `pro: true` of rol `admin`; een
  ontbrekend of onbekend record betekent "geen Pro", niet "toegang bij twijfel" — dat is hier
  juist de paywall zelf, niet een bestaand betalend account. `Gebruiker.pro` wordt uitsluitend
  gezet door de Stripe-webhook (routes/abonnement.ts) of Kruisproduct-Pro (hierboven), nooit
  door een route rechtstreeks.
- **Pro haalt nooit iets van de gratis basis af.** Trainen, het voorstel, de pijnregel, voortgang,
  bibliotheek en schema op maat blijven gratis. Pro voegt toe, en laat zich zien met een Pro-plek
  (`toonProSlot()` in common.js) op de plek waar het iets toevoegt, nooit vóór de gratis inhoud.
  Een nieuw Pro-onderdeel: route achter `vereistPro` in routes/pro.ts, een regel in
  `PRO_ONDERDELEN` (common.js), een sectie op de Wetenschap-pagina en een test in de
  paywall-test ("zonder Pro 402 op elk Pro-onderdeel").
- **Pro binnen de harde regels.** Bijsturen per set, progressieregels, technieken, blokken en de
  lichte dag veranderen nooit de pijnregel of de max-één-stap-regel. Een training legt vast wat
  er gold (`TrainingOefening.progressie`/`techniek`, `Training.blok`/`fase`); zonder Pro geldt bij
  het starten weer de standaard, ook als het schema nog iets anders zegt.
- **Kruisproduct-Pro v2** (zie hub/CLAUDE.md voor de volledige afspraak): uitsluitend ACCRD, op
  kvk-nummer, en nooit automatisch — de klant claimt zelf via `POST /api/account/kruisproduct-claim`.
  `kruisproductKvkNummer` (niet `proBron`) is het filter waarop `kruisproductCron.ts` mag
  intrekken: een echte Stripe-betaling zet dat veld nooit, dus moet het ook nooit per ongeluk
  gezet worden buiten die route om. `proBron` is alleen `"accrd"` als Pro daarvandaan kwam, en
  moet dan ook altijd expliciet op `null` zodra een echte Stripe-betaling binnenkomt (de webhook
  doet dit al).
- **Accounts zoals CMMNTY**: registreren met bevestigingsmail, eenmalige tokens alleen als
  sha256-hash, vergrendeling na vijf missers, antwoorden verraden niet of een adres bestaat.
  `sessieVersie` gaat omhoog bij een nieuw wachtwoord: oudere sessies vervallen. Het
  eigenaarsaccount (seed, rol admin) kan niet zichzelf verwijderen.
- **AVG**: toestemming voor gezondheidsgegevens bij registratie (met `PRIVACY_VERSIE`); nieuwe
  soorten gegevens → privacyverklaring (frontend/privacy.html) en de export in routes/account.ts
  bijwerken, en de PRIVACY_VERSIE ophogen.
- **Pure logica los van de database** (progressie.ts, gewicht.ts), zodat die testbaar blijft.
- **Voorstellen worden niet opgeslagen** maar bij elke weergave berekend uit de geschiedenis vóór
  die training. Een training bewaart wel een momentopname van het schema (sets/range), zodat een
  schemawijziging de geschiedenis niet herschrijft.
- **De pijnregel en max één stap omhoog zijn harde regels.** De AI-coach (fase 5) mag het
  voorstel alleen binnen die grenzen aanpassen; bouw de vangrail in code ná de AI, niet in de prompt.
- **Schrijfacties tijdens een training gaan via de offline-wachtrij** (`verstuurViaWachtrij` in
  common.js) en moeten daarom idempotent zijn: sets via PUT op een vaste plek
  (training/oefening/setnummer), afronden mag twee keer binnenkomen.
- **Wetenschap-pagina bijwerken bij elke regelwijziging.** Elke regel in progressie.ts/fase.ts
  heeft daar een sectie (anker = `waaromAnker()` in training.js). Eerlijk over de zekerheid:
  preprints en praktijkregels heten zo.
- **Oefeningen hebben een vaste sleutel** (gelijk aan `exercise.id` in een programma-JSON). Een
  import werkt oefeningen op sleutel bij, zodat de geschiedenis blijft. Wissel nooit een sleutel.
- **Een training legt zijn fase vast** (intro/deload, aantal sets, doel-RIR) bij het starten.
- **Grafieken**: kleuren alleen via de `--grafiek-*`-tokens in styles.css (licht en donker apart
  gekozen en gecontroleerd op contrast). Eén y-as per grafiek, altijd een tooltip en een
  tabelweergave, een legenda vanaf twee reeksen.
- **Geen totaalscore voor herstel**: de vier signalen blijven los. De herstelcheck verandert het
  gewichtsvoorstel niet; hij stelt hooguit een deload voor.
- **Het schema op maat is gewoon een programmabestand.** De generator schrijft schema_version 1
  en de import doet de rest; bouw geen tweede weg naar de database. Een oefening die al bestaat
  (op sleutel, bibliotheek-id of naam) wordt hergebruikt met haar eigen gegevens, zodat een
  import niets overschrijft wat je zelf aanpaste. Elke combinatie van voorkeuren moet een geldig
  bestand opleveren: dat test generator.test.ts voor alle doelen, niveaus, dagen en opstellingen.
- **Bibliotheek is vastgepind** (BRON_COMMIT); afbeeldingen komen van raw.githubusercontent.com
  op die commit (staat in de CSP). De Nederlandse uitleg staat los in data/uitleg-nl.json.
- **Formules alleen in de backend** (lichaam.ts, voortgang.ts); de frontend toont wat de API
  teruggeeft. Elke formule heeft een sectie op de Wetenschap-pagina.
- **Mobiel eerst**: alles wat je tijdens een training aanraakt is minstens 44px hoog,
  invoervelden minstens 16px (anders zoomt iOS in).
- Sessiecookie is `SameSite=Lax` zoals CMMNTY; CSRF blijft gedekt door de Origin-check.
- **Uitgelogd na 15 minuten zonder activiteit.** Het sessietoken is 15 minuten geldig en elk
  verzoek van de gebruiker geeft een nieuw (`verlengSessie` in `plugins/requireAuth.ts`). Een
  verzoek van een timer (polling) stuurt `X-Rslnt-Achtergrond` mee via `api(…, { achtergrond:
  true })` en verlengt níet — voeg je een nieuwe timer toe die de API aanroept, zet dat er dan
  bij, anders blijft een onbeheerde telefoon eeuwig ingelogd. De pagina logt zelf ook uit
  (`bewaakInactiviteit` in `common.js`) en wist dan de offline-kopieën, maar niet de wachtrij.

## Later

Garmin is geschrapt. Fase 5 (AI-coach via de Anthropic SDK) staat nog open. De eerste AI zit er al:
`wensVertalen.ts` (Pro, `POST /api/pro/wens`) zet een wens in eigen woorden om naar de keuzes
van Schema op maat. Zelfde patroon voor elke volgende AI: alleen de tekst die nodig is naar
Anthropic, structured output, daarna een controle in code (`normaliseerWens`) en nooit zelf iets
opslaan of beslissen; in tests een nep-vrager (`zetWensVrager`), nooit een echt verzoek.
