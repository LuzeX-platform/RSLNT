// Integratietest over de echte API + database. Draait alleen met TEST_DATABASE_URL gezet
// (een lege, wegwerpbare database — de tabellen worden leeggemaakt!). Lokaal:
//   TEST_DATABASE_URL=postgresql://…/rslnt_test npx prisma migrate deploy
//   TEST_DATABASE_URL=postgresql://…/rslnt_test npm test
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const TEST_DB = process.env.TEST_DATABASE_URL;
const PROGRAMMA = JSON.parse(readFileSync(new URL("../programmas/benen-push-pull.json", import.meta.url), "utf8"));

describe("API", { skip: !TEST_DB && "TEST_DATABASE_URL niet gezet" }, () => {
  process.env.DATABASE_URL = TEST_DB;
  process.env.JWT_SECRET ??= "test-geheim";
  process.env.NODE_ENV ??= "test";
  delete process.env.SMTP_HOST; // mails gaan naar testPostvak in mailer.ts

  let app: import("fastify").FastifyInstance;
  let prisma: import("@prisma/client").PrismaClient;
  let cookie = "";
  let ikId = "";
  /** Een oefening van het eerste account, op sleutel. */
  const mijnOefening = (sleutel: string) => prisma.oefening.findUnique({ where: { gebruikerId_sleutel: { gebruikerId: ikId, sleutel } } });

  type Antwoord = { statusCode: number; json: () => any; body: string; headers: Record<string, unknown>; rawPayload: Buffer };
  async function vraag(method: string, url: string, payload?: unknown): Promise<Antwoord> {
    return app.inject({ method: method as "GET", url, payload: payload as object, headers: { cookie } });
  }

  /** Logt sets voor één oefening in een training: [[gewicht, reps, rir, pijn in de knie], …]. */
  async function log(trainingId: string, toId: string, sets: [number | null, number, number | null, number | null][]) {
    for (const [i, [gewicht, reps, rir, pijn]] of sets.entries()) {
      const body = { gewicht, reps, rir, pijn, pijnPlek: pijn === null ? null : "knie" };
      const res = await vraag("PUT", `/api/trainingen/${trainingId}/oefeningen/${toId}/sets/${i + 1}`, body);
      assert.equal(res.statusCode, 200);
    }
  }

  before(async () => {
    ({ prisma } = await import("../src/db.js"));
    await prisma.$executeRawUnsafe(
      'TRUNCATE "Gebruiker", "Programma", "Oefening", "Schema", "SchemaOefening", "Training", "TrainingOefening", "TrainingSet", "Lichaamsgewicht", "Profiel", "Lichaamsmeting", "Herstelcheck", "Voorkeuren" CASCADE',
    );
    const { hashWachtwoord } = await import("../src/auth.js");
    const eigenaar = await prisma.gebruiker.create({
      data: {
        email: "ik@test.nl",
        naam: "Ik",
        wachtwoordHash: await hashWachtwoord("goed-wachtwoord"),
        rol: "admin",
        emailBevestigdOp: new Date(),
      },
    });
    ikId = eigenaar.id;
    const { bouwApp } = await import("../src/app.js");
    app = await bouwApp({ logger: false });
  });

  after(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  test("zonder login geen toegang", async () => {
    assert.equal((await vraag("GET", "/api/vandaag")).statusCode, 401);
    assert.equal((await vraag("GET", "/api/gezondheid")).statusCode, 200);
  });

  test("inloggen: fout wachtwoord geweigerd, goed wachtwoord geeft een sessiecookie", async () => {
    const fout = await vraag("POST", "/api/auth/inloggen", { email: "ik@test.nl", wachtwoord: "fout" });
    assert.equal(fout.statusCode, 401);
    const goed = await vraag("POST", "/api/auth/inloggen", { email: "IK@test.nl", wachtwoord: "goed-wachtwoord" });
    assert.equal(goed.statusCode, 200);
    const header = goed.headers["set-cookie"];
    cookie = (Array.isArray(header) ? header[0] : String(header)).split(";")[0];
    assert.equal((await vraag("GET", "/api/auth/sessie")).json().gebruiker.email, "ik@test.nl");
  });

  test("na 15 minuten zonder activiteit uitgelogd; activiteit verlengt, een timer niet", async () => {
    const jwt = (await import("jsonwebtoken")).default;
    const nu = Math.floor(Date.now() / 1000);
    // Een token zoals de server het uitgeeft, maar met een uitgiftetijd in het verleden.
    const token = (secondenGeleden: number, exp = 90 * 24 * 60 * 60) =>
      `luzex_rslnt_sessie=${jwt.sign({ gebruikerId: ikId, email: "ik@test.nl", versie: 0, iat: nu - secondenGeleden, exp: nu - secondenGeleden + exp }, process.env.JWT_SECRET!)}`;
    const met = (c: string, extra: Record<string, string> = {}) =>
      app.inject({ method: "GET", url: "/api/vandaag", headers: { cookie: c, ...extra } });

    // 16 minuten oud: weg, ook als het token zelf (zoals vóór deze regel) 90 dagen zou gelden.
    assert.equal((await met(token(16 * 60))).statusCode, 401);
    const sessie = await app.inject({ method: "GET", url: "/api/auth/sessie", headers: { cookie: token(16 * 60) } });
    assert.equal(sessie.json().gebruiker, null);

    // 5 minuten oud en jij doet iets: nieuw token, weer 15 minuten.
    const actief = await met(token(5 * 60));
    assert.equal(actief.statusCode, 200);
    const nieuw = String(actief.headers["set-cookie"] ?? "");
    assert.match(nieuw, /luzex_rslnt_sessie=/);
    assert.match(nieuw, /Max-Age=900/);

    // Hetzelfde, maar van een timer: wel antwoord, geen verlenging.
    const timer = await met(token(5 * 60), { "x-rslnt-achtergrond": "1" });
    assert.equal(timer.statusCode, 200);
    assert.equal(timer.headers["set-cookie"], undefined);

    // Net uitgegeven: niet bij elk verzoek een nieuwe cookie.
    assert.equal((await met(token(10))).headers["set-cookie"], undefined);
  });

  test("schrijven met een vreemde Origin wordt geweigerd", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/trainingen",
      payload: { schemaId: "A" },
      headers: { cookie, origin: "https://kwaadaardig.example", host: "localhost:80" },
    });
    assert.equal(res.statusCode, 403);
  });

  test("zonder programma: niets aan de beurt", async () => {
    const vandaag = (await vraag("GET", "/api/vandaag")).json();
    assert.equal(vandaag.programma, null);
    assert.equal(vandaag.volgendeSchema, null);
  });

  test("programma-import: fouten worden benoemd, controle slaat niets op", async () => {
    const kapot = structuredClone(PROGRAMMA);
    kapot.workouts[0].exercises[0].exercise_id = "bestaat_niet";
    kapot.exercises[0].alternatives.push("ook_niet");
    const fout = await vraag("POST", "/api/programmas/import", { bestand: kapot });
    assert.equal(fout.statusCode, 400);
    assert.ok(fout.json().fouten.some((f: string) => f.includes("bestaat_niet")));
    assert.ok(fout.json().fouten.some((f: string) => f.includes("ook_niet")));

    const controle = await vraag("POST", "/api/programmas/import?controle=1", { bestand: PROGRAMMA });
    assert.equal(controle.statusCode, 200);
    assert.ok(controle.json().waarschuwingen.length > 0); // de pijnregel uit het bestand
    assert.equal(await prisma.programma.count(), 0);
  });

  test("programma-import: Benen / Push / Pull wordt actief, met introfase", async () => {
    const res = await vraag("POST", "/api/programmas/import", { bestand: PROGRAMMA, activeren: true });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().nieuw, true);

    const vandaag = (await vraag("GET", "/api/vandaag")).json();
    assert.equal(vandaag.programma.naam, "Benen / Push / Pull");
    assert.equal(vandaag.programma.fase.fase, "intro");
    assert.equal(vandaag.programma.fase.week, 1);
    assert.equal(vandaag.volgendeSchema.code, "A");
    assert.equal(vandaag.volgendeSchema.naam, "Benen");
    assert.deepEqual(vandaag.schemas.map((s: any) => s.code), ["A", "B", "C"]);

    const trapBar = await mijnOefening("trap_bar_deadlift");
    assert.equal(trapBar?.knieGevoelig, true);
    assert.equal(trapBar?.gewichtsstap, 5);
    assert.deepEqual(trapBar?.alternatieven, ["goblet_squat", "hack_squat"]);
    const bss = await mijnOefening("bulgarian_split_squat");
    assert.equal(bss?.perKant, true);
  });

  test("opnieuw importeren werkt het programma bij in plaats van een tweede te maken", async () => {
    const res = await vraag("POST", "/api/programmas/import", { bestand: PROGRAMMA, activeren: true });
    assert.equal(res.json().nieuw, false);
    assert.equal(await prisma.programma.count(), 1);
    assert.equal(await prisma.schema.count(), 3);
  });

  let benen = "";
  let trapBarRegel = "";

  test("training A in de introfase: 2 sets, RIR 3, rusttijd en cue", async () => {
    const vandaag = (await vraag("GET", "/api/vandaag")).json();
    benen = (await vraag("POST", "/api/trainingen", { schemaId: vandaag.volgendeSchema.id })).json().id;
    const detail = (await vraag("GET", `/api/trainingen/${benen}`)).json();
    assert.equal(detail.training.fase, "intro");
    assert.equal(detail.training.schemaCode, "A");
    assert.match(detail.training.opwarmen, /fietsen of roeien/);
    const trapBar = detail.oefeningen[0];
    trapBarRegel = trapBar.id;
    assert.equal(trapBar.naam, "Trap bar deadlift");
    assert.equal(trapBar.aantalSets, 2);
    assert.equal(trapBar.minSets, 2);
    assert.equal(trapBar.doelRir, 3);
    assert.equal(trapBar.rustSeconden, 180);
    assert.match(trapBar.cue, /3 sec zakken/);
    assert.deepEqual(trapBar.alternatieven.map((a: any) => a.naam), ["Goblet squat", "Hack squat"]);
  });

  test("wisselen: alleen naar een alternatief, terug kan altijd, niet meer na een gelogde set", async () => {
    const alternatieven = (await vraag("GET", `/api/trainingen/${benen}`)).json().oefeningen[0].alternatieven;
    const goblet = alternatieven.find((a: any) => a.naam === "Goblet squat");
    const latPulldown = await mijnOefening("lat_pulldown");

    const ongeldig = await vraag("PATCH", `/api/trainingen/${benen}/oefeningen/${trapBarRegel}/wissel`, { oefeningId: latPulldown!.id });
    assert.equal(ongeldig.statusCode, 400);

    const gewisseld = (await vraag("PATCH", `/api/trainingen/${benen}/oefeningen/${trapBarRegel}/wissel`, { oefeningId: goblet.id })).json();
    assert.equal(gewisseld.oefeningen[0].naam, "Goblet squat");
    assert.equal(gewisseld.oefeningen[0].gewisseld.van, "Trap bar deadlift");
    assert.ok(gewisseld.oefeningen[0].alternatieven.some((a: any) => a.naam === "Trap bar deadlift"));

    const terug = (await vraag("PATCH", `/api/trainingen/${benen}/oefeningen/${trapBarRegel}/wissel`, { oefeningId: null })).json();
    assert.equal(terug.oefeningen[0].naam, "Trap bar deadlift");
    assert.equal(terug.oefeningen[0].gewisseld, null);

    await log(benen, trapBarRegel, [[80, 8, 3, 1]]);
    const teLaat = await vraag("PATCH", `/api/trainingen/${benen}/oefeningen/${trapBarRegel}/wissel`, { oefeningId: goblet.id });
    assert.equal(teLaat.statusCode, 409);
  });

  test("pijn per set: hoeveel en waar; de oude app met kniepijn blijft werken", async () => {
    const regel = (await vraag("GET", `/api/trainingen/${benen}`)).json().oefeningen[1].id;
    const pad = `/api/trainingen/${benen}/oefeningen/${regel}/sets/1`;
    const zet = async (pijn: object) => {
      const res = await vraag("PUT", pad, { gewicht: 100, reps: 10, rir: 2, ...pijn });
      return res.statusCode === 200 ? [res.json().set.pijn, res.json().set.pijnPlek] : res.statusCode;
    };
    assert.deepEqual(await zet({ pijn: 5, pijnPlek: "schouder" }), [5, "schouder"]);
    assert.deepEqual(await zet({ pijn: 2 }), [2, null]);
    // Een plek zonder cijfer zegt niets.
    assert.deepEqual(await zet({ pijn: null, pijnPlek: "pols" }), [null, null]);
    // Oude versie van de app (of iets uit de offline-wachtrij van daarvoor): kniepijn = pijn in de knie.
    assert.deepEqual(await zet({ kniepijn: 3 }), [3, "knie"]);
    assert.deepEqual(await zet({ kniepijn: null }), [null, null]);
    assert.equal(await zet({ pijn: 3, pijnPlek: "teen" }), 400);
    assert.equal(await zet({ pijn: 11 }), 400);
    const detail = (await vraag("GET", `/api/trainingen/${benen}`)).json();
    assert.deepEqual(Object.keys(detail.oefeningen[1].sets[0]).sort(), ["gewicht", "nummer", "pijn", "pijnPlek", "reps", "rir", "soort"]);
    assert.equal((await vraag("DELETE", pad)).statusCode, 200);
  });

  test("introtraining op de bovenkant met RIR 3: de volgende keer één stap (5 kg) omhoog", async () => {
    await log(benen, trapBarRegel, [[80, 8, 3, 1], [80, 8, 3, 1]]);
    const detail = (await vraag("POST", `/api/trainingen/${benen}/afronden`)).json();
    assert.equal(detail.oefeningen[0].volgendeKeer.actie, "omhoog");
    assert.equal(detail.oefeningen[0].volgendeKeer.gewicht, 85);
  });

  test("rotatie: na A komt B, daarna C", async () => {
    const b = (await vraag("GET", "/api/vandaag")).json().volgendeSchema;
    assert.equal(b.code, "B");
    const bId = (await vraag("POST", "/api/trainingen", { schemaId: b.id })).json().id;
    await vraag("POST", `/api/trainingen/${bId}/afronden`);
    assert.equal((await vraag("GET", "/api/vandaag")).json().volgendeSchema.code, "C");
  });

  test("FIT-export: afgeronde training als Garmin-bestand; niet afgerond of zonder sets → 409", async () => {
    const res = await vraag("GET", `/api/trainingen/${benen}/fit`);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["content-type"], "application/vnd.ant.fit");
    assert.match(String(res.headers["content-disposition"]), /^attachment; filename="rslnt-\d{4}-\d{2}-\d{2}-A\.fit"$/);
    const { Decoder, Stream } = await import("@garmin/fitsdk");
    const decoder = new Decoder(Stream.fromByteArray(res.rawPayload));
    assert.ok(decoder.checkIntegrity());
    const { messages } = decoder.read();
    assert.equal(messages.sessionMesgs[0].subSport, "strengthTraining");
    const sets = messages.setMesgs.filter((s) => s.setType === "active");
    assert.deepEqual(
      sets.map((s) => [s.weight, s.repetitions]),
      [
        [80, 8],
        [80, 8],
      ],
    );
    assert.deepEqual(sets[0].category, ["deadlift"]);

    // B is afgerond zonder één set.
    const leeg = await prisma.training.findFirstOrThrow({ where: { gebruikerId: ikId, status: "afgerond", oefeningen: { none: { sets: { some: {} } } } } });
    assert.equal((await vraag("GET", `/api/trainingen/${leeg.id}/fit`)).json().errorCode, "GEEN_SETS");

    const { volgendeSchema } = (await vraag("GET", "/api/vandaag")).json();
    const bezig = (await vraag("POST", "/api/trainingen", { schemaId: volgendeSchema.id })).json().id;
    const nietAf = await vraag("GET", `/api/trainingen/${bezig}/fit`);
    assert.equal(nietAf.statusCode, 409);
    assert.equal(nietAf.json().errorCode, "TRAINING_NIET_AFGEROND");
    assert.equal((await vraag("DELETE", `/api/trainingen/${bezig}`)).statusCode, 200);
  });

  test("nu deloaden: halve sets, zelfde gewicht als de laatste normale keer", async () => {
    const { programma } = (await vraag("GET", "/api/vandaag")).json();
    assert.equal((await vraag("POST", `/api/programmas/${programma.id}/deload`, { aan: true })).statusCode, 200);
    assert.equal((await vraag("GET", "/api/vandaag")).json().programma.fase.fase, "deload");

    const schemas = (await vraag("GET", "/api/vandaag")).json().schemas;
    const a = schemas.find((s: any) => s.code === "A");
    const deloadId = (await vraag("POST", "/api/trainingen", { schemaId: a.id })).json().id;
    const detail = (await vraag("GET", `/api/trainingen/${deloadId}`)).json();
    assert.equal(detail.training.fase, "deload");
    assert.equal(detail.oefeningen[0].aantalSets, 2); // 4 × 0,5
    assert.equal(detail.oefeningen[0].voorstel.actie, "deload");
    assert.equal(detail.oefeningen[0].voorstel.gewicht, 80);
    await vraag("DELETE", `/api/trainingen/${deloadId}`);

    await vraag("POST", `/api/programmas/${programma.id}/deload`, { aan: false });
    assert.equal((await vraag("GET", "/api/vandaag")).json().programma.fase.fase, "intro");
  });

  test("schema aanpassen (rust, RIR, cue) raakt de geschiedenis niet", async () => {
    const { schemas } = (await vraag("GET", "/api/schemas")).json();
    const a = schemas.find((s: any) => s.code === "A");
    const regels = a.oefeningen.map((r: any) => ({
      oefeningId: r.oefeningId,
      aantalSets: r.aantalSets,
      minSets: r.minSets,
      repsMin: r.repsMin,
      repsMax: r.repsMax,
      supersetGroep: r.supersetGroep,
      rustSeconden: r.rustSeconden,
      doelRir: r.doelRir,
      cue: r.cue,
    }));
    regels[0].rustSeconden = 240;
    regels[0].cue = "Nieuwe cue";
    assert.equal((await vraag("PUT", `/api/schemas/${a.id}`, { oefeningen: regels })).statusCode, 200);
    const fout = await vraag("PUT", `/api/schemas/${a.id}`, { oefeningen: [{ ...regels[0], repsMin: 12, repsMax: 8 }] });
    assert.equal(fout.statusCode, 400);

    const oud = (await vraag("GET", `/api/trainingen/${benen}`)).json();
    assert.equal(oud.oefeningen[0].rustSeconden, 180);
    assert.match(oud.oefeningen[0].cue, /3 sec zakken/);
  });

  test("oefening toevoegen krijgt een sleutel; knie-gevoelig mag (programma's), hoeft niet", async () => {
    const nieuw = await vraag("POST", "/api/oefeningen", {
      naam: "Belt squat", materiaal: "machine", gewichtsstap: 5, perKant: false, knieGevoelig: true,
    });
    assert.equal(nieuw.statusCode, 200);
    assert.equal(nieuw.json().oefening.sleutel, "belt_squat");
    assert.equal(nieuw.json().oefening.knieGevoelig, true);
    const dubbel = await vraag("POST", "/api/oefeningen", {
      naam: "Belt squat", materiaal: "machine", gewichtsstap: 5, perKant: false, knieGevoelig: true,
    });
    assert.equal(dubbel.statusCode, 409);
    // De schema-editor stuurt het niet meer mee.
    const zonder = await vraag("POST", "/api/oefeningen", { naam: "Pendulum squat", materiaal: "machine", gewichtsstap: 5, perKant: false });
    assert.equal(zonder.statusCode, 200);
    assert.equal(zonder.json().oefening.knieGevoelig, false);
  });

  test("het programmabestand is terug te downloaden", async () => {
    const { programmas } = (await vraag("GET", "/api/programmas")).json();
    const res = await vraag("GET", `/api/programmas/${programmas[0].id}/bestand`);
    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-disposition"]), /split_legs_push_pull_v1\.json/);
    assert.equal(res.json().program.id, "split_legs_push_pull_v1");
  });

  test("lichaamsgewicht met 7-daags gemiddelde", async () => {
    const { verschuifDag, vandaag } = await import("../src/datum.js");
    const dag = vandaag();
    await vraag("PUT", `/api/lichaamsgewicht/${verschuifDag(dag, -2)}`, { gewicht: 81 });
    await vraag("PUT", `/api/lichaamsgewicht/${dag}`, { gewicht: 81.4 });
    await vraag("PUT", `/api/lichaamsgewicht/${dag}`, { gewicht: 81.6 }); // overschrijft
    assert.equal((await vraag("PUT", `/api/lichaamsgewicht/${dag}`, { gewicht: 8 })).statusCode, 400);
    assert.equal((await vraag("PUT", "/api/lichaamsgewicht/2026-02-30", { gewicht: 81 })).statusCode, 400);

    const res = (await vraag("GET", "/api/lichaamsgewicht")).json();
    assert.equal(res.metingen.length, 2);
    assert.equal(res.gemiddelde7, 81.3);
    assert.equal((await vraag("GET", "/api/vandaag")).json().gewicht.gemiddelde7, 81.3);

    await vraag("DELETE", `/api/lichaamsgewicht/${dag}`);
    assert.equal((await vraag("GET", "/api/lichaamsgewicht")).json().metingen.length, 1);
  });

  test("gezondheidsmenu: zonder profiel zie je wat er ontbreekt, het doel komt uit je programma", async () => {
    const lichaam = (await vraag("GET", "/api/lichaam")).json();
    assert.deepEqual(lichaam.ontbreekt, ["lengte", "geboortedatum", "geslacht"]);
    assert.equal(lichaam.doel.gewicht, 90);
    assert.equal(lichaam.doel.tempoMin, 0.25);
    assert.equal(lichaam.doel.tempoMax, 0.5);
    assert.equal(lichaam.doel.bron, "programma");
    assert.equal(lichaam.energie, null);
  });

  test("gezondheidsmenu: profiel en omtrekmaten geven BMI, vet%, FFMI en energie", async () => {
    assert.equal((await vraag("PUT", "/api/profiel", { lengteCm: 50 })).statusCode, 400);
    const profiel = await vraag("PUT", "/api/profiel", {
      lengteCm: 200, geslacht: "man", geboortedatum: "1995-01-01", activiteit: "licht",
    });
    assert.equal(profiel.statusCode, 200);

    let lichaam = (await vraag("GET", "/api/lichaam")).json();
    assert.deepEqual(lichaam.ontbreekt, []);
    assert.equal(lichaam.gewicht.gemiddelde7, 81);
    assert.deepEqual(lichaam.samenstelling.bmi, { waarde: 20.3, categorie: "gezond gewicht" });
    assert.equal(lichaam.energie.methode, "Mifflin-St Jeor");

    const { vandaag } = await import("../src/datum.js");
    assert.equal((await vraag("PUT", `/api/lichaamsmetingen/${vandaag()}`, { tailleCm: 85, nekCm: 39 })).statusCode, 200);
    lichaam = (await vraag("GET", "/api/lichaam")).json();
    assert.equal(lichaam.samenstelling.vet.waarde, 12.3);
    assert.equal(lichaam.samenstelling.vet.bron, "geschat");
    assert.equal(lichaam.samenstelling.ffmi.ffmi, 17.8);
    assert.equal(lichaam.samenstelling.tailleLengte.ratio, 0.43);
    assert.equal(lichaam.energie.methode, "Katch-McArdle");
    assert.equal(lichaam.energie.eiwit.min, 130);

    // Zelf gemeten vetpercentage gaat voor de schatting.
    await vraag("PUT", `/api/lichaamsmetingen/${vandaag()}`, { tailleCm: 85, nekCm: 39, vetpercentage: 15 });
    lichaam = (await vraag("GET", "/api/lichaam")).json();
    assert.deepEqual([lichaam.samenstelling.vet.waarde, lichaam.samenstelling.vet.bron], [15, "gemeten"]);

    // Eigen doel gaat voor het doel uit het programma.
    await vraag("PUT", "/api/profiel", { doelgewicht: 88, tempoMin: 0.2, tempoMax: 0.4 });
    lichaam = (await vraag("GET", "/api/lichaam")).json();
    assert.deepEqual([lichaam.doel.gewicht, lichaam.doel.bron], [88, "profiel"]);
  });

  test("herstelcheck: losse signalen, ook op het beginscherm", async () => {
    const { vandaag } = await import("../src/datum.js");
    assert.equal((await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 6, spierpijn: 1, energie: 1, pijn: 1 })).statusCode, 400);
    assert.equal((await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 2, spierpijn: 2, energie: 4 })).statusCode, 400);
    assert.equal((await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 2, spierpijn: 2, energie: 4, pijn: 3, pijnPlekken: ["teen"] })).statusCode, 400);
    // Oude versie van de app: kniepijn telt als pijntjes in de knie.
    const oud = (await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 2, spierpijn: 2, energie: 4, kniepijn: 3 })).json();
    assert.deepEqual([oud.check.pijn, oud.check.pijnPlekken], [3, ["knie"]]);
    const plekken = (await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 2, spierpijn: 2, energie: 4, pijn: 3, pijnPlekken: ["schouder", "pols", "schouder"] })).json();
    assert.deepEqual(plekken.check.pijnPlekken, ["schouder", "pols"]);
    assert.deepEqual(plekken.signalen.map((s: any) => [s.item, s.label]).at(-1), ["pijn", "Pijntjes"]);
    const res = (await vraag("PUT", `/api/herstel/${vandaag()}`, { slaap: 2, spierpijn: 2, energie: 4, pijn: 1 })).json();
    assert.deepEqual(res.signalen.map((s: any) => s.status), ["let_op", "goed", "goed", "goed"]);
    assert.deepEqual(res.check.pijnPlekken, []);
    assert.deepEqual((await vraag("GET", "/api/herstel")).json().checks[0].pijnPlekken, []);
    const scherm = (await vraag("GET", "/api/vandaag")).json();
    assert.equal(scherm.herstel.check.slaap, 2);
    assert.equal(scherm.herstel.deloadOverwegen, false);
  });

  test("voortgang: gewicht met doelband, sets per spiergroep, e1RM en te volle trainingen", async () => {
    const v = (await vraag("GET", "/api/voortgang")).json();
    assert.ok(v.gewicht.reeks.length >= 1);
    assert.deepEqual([v.gewicht.band.tempoMin, v.gewicht.band.tempoMax], [0.2, 0.4]);
    assert.equal(v.gewicht.doelgewicht, 88);

    const trapBar = v.oefeningen.find((o: any) => o.naam === "Trap bar deadlift");
    assert.equal(trapBar.record.e1rm, 109.3); // 80 kg × (1 + (8 + 3) / 30)
    const quads = v.volume.rijen.find((r: any) => r.spier === "quads");
    assert.equal(quads.label, "Voorkant bovenbeen");
    assert.equal(quads.recent, 2); // twee gelogde sets trap bar, in de laatste 7 dagen
    // Alles is van deze week: nog geen eerdere weken voor een gemiddelde.
    assert.equal(v.volume.weken, 0);
    assert.equal(quads.gemiddeld, null);
    assert.ok(v.volume.rijen.some((r: any) => r.spier === "abs" && r.recent === 0)); // ook spieren zonder sets

    const benen = v.perTraining.trainingen.find((t: any) => t.code === "A");
    assert.deepEqual(benen.teVol[0], { spier: "quads", sets: 13, label: "Voorkant bovenbeen" });
  });

  test("voortgang werkt bij na je tweede training, ook als die in een nieuwe week valt", async () => {
    // Zoals het ging: training 1 vorige week, training 2 vandaag. Vroeger toonde de grafiek dan
    // alleen het gemiddelde van de afgelopen, volle weken: training 2 veranderde er niets aan.
    const oud = await prisma.training.findUniqueOrThrow({ where: { id: benen } });
    await prisma.training.update({ where: { id: benen }, data: { datum: new Date(oud.datum.getTime() - 8 * 86_400_000) } });
    let nieuw = "";
    try {
      const voor = (await vraag("GET", "/api/voortgang")).json();
      const quadsVoor = voor.volume.rijen.find((r: any) => r.spier === "quads");
      assert.deepEqual([quadsVoor.recent, quadsVoor.gemiddeld, voor.volume.weken], [0, 2, 1]);

      const { volgendeSchema } = (await vraag("GET", "/api/vandaag")).json();
      nieuw = (await vraag("POST", "/api/trainingen", { schemaId: volgendeSchema.id })).json().id;
      const eerste = (await vraag("GET", `/api/trainingen/${nieuw}`)).json().oefeningen[0];
      await log(nieuw, eerste.id, [[40, 10, 2, null], [40, 10, 2, null]]);
      await vraag("POST", `/api/trainingen/${nieuw}/afronden`);

      const na = (await vraag("GET", "/api/voortgang")).json();
      const spier = (await prisma.oefening.findUniqueOrThrow({ where: { id: eerste.oefeningId } })).spierenPrimair[0];
      const rij = na.volume.rijen.find((r: any) => r.spier === spier);
      assert.equal(rij.recent, 2, "de sets van vandaag staan meteen in de grafiek");
      assert.equal(na.volume.rijen[0].recent, 2, "wat je net trainde staat bovenaan");
      // De krachtgrafiek opent op de training van vandaag.
      assert.equal(na.oefeningen[0].id, eerste.oefeningId);
      assert.equal(na.oefeningen[0].punten.at(-1).e1rm, 56); // 40 × (1 + (10 + 2) / 30)
    } finally {
      if (nieuw) await vraag("DELETE", `/api/trainingen/${nieuw}`);
      await prisma.training.update({ where: { id: benen }, data: { datum: oud.datum } });
    }
  });

  test("bibliotheek: zoeken in het Nederlands, gekoppeld aan je programma, foto's van de vastgepinde bron", async () => {
    const lijst = (await vraag("GET", "/api/bibliotheek?zoek=bankdrukken")).json();
    assert.ok(lijst.totaal > 5);
    assert.equal(lijst.oefeningen[0].basislijst, true);
    assert.match(lijst.oefeningen[0].afbeelding, /^https:\/\/raw\.githubusercontent\.com\/yuhonas\/free-exercise-db\/[0-9a-f]{40}\//);

    // De import heeft leg_press aan de bibliotheek gekoppeld (via de basislijst).
    const leg = (await vraag("GET", "/api/bibliotheek/Leg_Press")).json();
    assert.equal(leg.inDatabase.sleutel, "leg_press");
    assert.deepEqual(leg.inProgramma.map((s: any) => s.code), ["A"]);
    assert.equal(leg.oefening.knieGevoelig, true);
    assert.equal(leg.oefening.knieGeschat, false);
    assert.ok(leg.oefening.uitleg.length > 0 && leg.oefening.afbeeldingen.length === 2);
    // Nederlandse uitleg uit data/uitleg-nl.json, niet het Engels van de bron.
    assert.equal(leg.oefening.uitlegTaal, "nl");
    assert.match(leg.oefening.uitleg[0], /leg press/i);
    assert.doesNotMatch(leg.oefening.uitleg.join(" "), /\bthe\b/);
    assert.ok(leg.vergelijkbaar.every((o: any) => o.patroon === "knie_dominant"));
    assert.equal((await vraag("GET", "/api/bibliotheek/Bestaat_Niet")).statusCode, 404);

    // In een training zie je waar de uitleg staat.
    const { oefeningen } = (await vraag("GET", "/api/schemas")).json().schemas[0];
    assert.equal(oefeningen.find((r: any) => r.oefening.sleutel === "leg_press").oefening.bibliotheekId, "Leg_Press");
  });

  test("bibliotheek: favoriet, niet voor mij en toevoegen aan een training", async () => {
    assert.equal((await vraag("PUT", "/api/bibliotheek/Hack_Squat/status", { status: "favoriet" })).json().status, "favoriet");
    assert.equal((await vraag("PUT", "/api/bibliotheek/Leg_Press/status", { status: "uitgesloten" })).json().status, "uitgesloten");
    // Wisselen van favoriet naar uitgesloten haalt hem uit de andere lijst.
    await vraag("PUT", "/api/bibliotheek/Barbell_Squat/status", { status: "favoriet" });
    await vraag("PUT", "/api/bibliotheek/Barbell_Squat/status", { status: "uitgesloten" });
    let v = (await vraag("GET", "/api/voorkeuren")).json();
    assert.deepEqual(v.voorkeuren.favorieten, ["Hack_Squat"]);
    assert.deepEqual(v.voorkeuren.uitgesloten, ["Leg_Press", "Barbell_Squat"]);
    assert.equal((await vraag("GET", "/api/bibliotheek?lijst=favorieten")).json().totaal, 1);
    await vraag("PUT", "/api/bibliotheek/Barbell_Squat/status", { status: "geen" });
    v = (await vraag("GET", "/api/voorkeuren")).json();
    assert.deepEqual(v.voorkeuren.uitgesloten, ["Leg_Press"]);

    // Een oefening van buiten de basislijst toevoegen: krijgt een sleutel en de koppeling.
    const { schemas } = (await vraag("GET", "/api/schemas")).json();
    const b = schemas.find((s: any) => s.code === "B");
    const toe = await vraag("POST", "/api/bibliotheek/Barbell_Full_Squat/toevoegen", { schemaId: b.id });
    assert.equal(toe.statusCode, 200);
    assert.equal(toe.json().oefening.sleutel, "barbell_full_squat");
    assert.equal(toe.json().oefening.bibliotheekId, "Barbell_Full_Squat");
    assert.equal(toe.json().oefening.knieGevoelig, true);
    const nogEens = await vraag("POST", "/api/bibliotheek/Barbell_Full_Squat/toevoegen", { schemaId: b.id });
    assert.equal(nogEens.statusCode, 409);
    const na = (await vraag("GET", "/api/schemas")).json().schemas.find((s: any) => s.code === "B");
    assert.equal(na.oefeningen.at(-1).oefening.sleutel, "barbell_full_squat");
    assert.equal(na.oefeningen.at(-1).aantalSets, 3);
    // Uit de basislijst: de bestaande oefening wordt hergebruikt, geen tweede "Face pull".
    const c = schemas.find((s: any) => s.code === "C");
    const dubbel = await vraag("POST", "/api/bibliotheek/Face_Pull/toevoegen", { schemaId: c.id });
    assert.equal(dubbel.statusCode, 409, "face pull staat al in Pull");
    const face = await vraag("POST", "/api/bibliotheek/Face_Pull/toevoegen", { schemaId: b.id });
    assert.equal(face.statusCode, 200);
    assert.equal(face.json().oefening.sleutel, "face_pull");
    assert.equal(await prisma.oefening.count({ where: { naam: { equals: "Face pull", mode: "insensitive" } } }), 1);
  });

  test("personaliseren: voorkeuren, haalbaarheid en een voorstel dat je geschiedenis behoudt", async () => {
    assert.equal((await vraag("PUT", "/api/voorkeuren", { doel: "spiermassa", ervaring: "gevorderd", dagenPerWeek: 9, minutenPerTraining: 60, materiaal: [], blessures: [], focus: [] })).statusCode, 400);
    assert.equal((await vraag("PUT", "/api/voorkeuren", { doel: "spiermassa", ervaring: "gevorderd", dagenPerWeek: 3, minutenPerTraining: 60, materiaal: ["zwembad"], blessures: [], focus: [] })).statusCode, 400);
    const { vandaag, verschuifDag } = await import("../src/datum.js");
    const opslaan = await vraag("PUT", "/api/voorkeuren", {
      doel: "spiermassa",
      ervaring: "gevorderd",
      dagenPerWeek: 3,
      minutenPerTraining: 75,
      materiaal: ["dumbbell", "barbell", "trap_bar", "kabel", "machine", "stang"],
      blessures: ["knie"],
      focus: ["side_delts"],
      doelgewicht: 90,
      streefdatum: verschuifDag(vandaag(), 70),
    });
    assert.equal(opslaan.statusCode, 200);
    assert.equal(opslaan.json().lichaam.haalbaarheid.oordeel, "te_snel"); // 10 weken voor ~9 kg
    assert.equal((await vraag("GET", "/api/profiel")).json().profiel.streefdatum, verschuifDag(vandaag(), 70));

    const voorstel = (await vraag("POST", "/api/voorstel")).json();
    assert.equal(voorstel.controle.ok, true);
    assert.deepEqual(voorstel.controle.waarschuwingen, []);
    assert.equal(voorstel.sessies.length, 3);
    assert.equal(voorstel.bestand.program.id, "op_maat");
    assert.equal(voorstel.bestaatAl, null);
    const alle = voorstel.sessies.flatMap((s: any) => s.regels);
    assert.ok(alle.some((r: any) => r.sleutel === "hack_squat"), "favoriet");
    assert.ok(!alle.some((r: any) => r.sleutel === "leg_press"), "uitgesloten");
    for (const s of voorstel.sessies) assert.ok(s.regels.filter((r: any) => r.knieGevoelig).length <= 1);
    // Per spiergroep is er met een gevoelige knie één kniebelastende plek per week: de favoriet
    // (hack squat) gaat voor op trap bar deadlift, ook al heeft die geschiedenis.
    assert.equal(alle.filter((r: any) => r.knieGevoelig).length, 1);

    const voor = (await mijnOefening("trap_bar_deadlift"))!;
    const imp = await vraag("POST", "/api/programmas/import", { bestand: voorstel.bestand, activeren: true });
    assert.equal(imp.statusCode, 200, JSON.stringify(imp.json()));
    const scherm = (await vraag("GET", "/api/vandaag")).json();
    assert.match(scherm.programma.naam, /^Op maat/);
    assert.equal(scherm.volgendeSchema.code, "A");
    // Zelfde oefening, zelfde id: de opbouw loopt door.
    const na = (await mijnOefening("trap_bar_deadlift"))!;
    assert.equal(na.id, voor.id);
    assert.equal(na.gewichtsstap, voor.gewichtsstap);
    assert.equal((await vraag("POST", "/api/voorstel")).json().bestaatAl.actief, true);
  });

  // ---------- Accounts: registreren, isolatie, wachtwoord, export, verwijderen ----------

  let cookieB = "";
  const vraagAls = (c: string, method: string, url: string, payload?: unknown): Promise<Antwoord> =>
    app.inject({ method: method as "GET", url, payload: payload as object, headers: { cookie: c } });
  const sessieCookie = (res: Antwoord) => {
    const header = res.headers["set-cookie"];
    return (Array.isArray(header) ? header[0] : String(header)).split(";")[0];
  };
  const tokenUit = (tekst: string) => /token=([0-9a-f]+)/.exec(tekst)![1];

  test("registreren: toestemming verplicht, bevestigingsmail, pas inloggen na bevestigen", async () => {
    const { testPostvak } = await import("../src/mailer.js");
    const gegevens = { naam: "Bo", email: "Bo@Test.nl", wachtwoord: "bo-wachtwoord-1" };
    assert.equal((await vraagAls("", "POST", "/api/auth/registreren", gegevens)).statusCode, 400);
    assert.equal((await vraagAls("", "POST", "/api/auth/registreren", { ...gegevens, toestemming: false })).statusCode, 400);
    assert.equal((await vraagAls("", "POST", "/api/auth/registreren", { ...gegevens, toestemming: true })).statusCode, 200);
    const eerste = testPostvak.at(-1)!;
    assert.equal(eerste.naar, "bo@test.nl");
    assert.match(eerste.tekst, /\/bevestigen\.html\?token=[0-9a-f]{64}/);
    const g = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "bo@test.nl" } });
    assert.equal(g.rol, "lid");
    assert.ok(g.toestemmingOp && g.privacyVersie);
    assert.equal(g.emailBevestigdOp, null);

    const vroeg = await vraagAls("", "POST", "/api/auth/inloggen", { email: "bo@test.nl", wachtwoord: "bo-wachtwoord-1" });
    assert.equal(vroeg.statusCode, 403);
    assert.equal(vroeg.json().errorCode, "EMAIL_NIET_BEVESTIGD");

    // Nog eens registreren: zelfde antwoord, nieuwe mail, de oude link vervalt.
    assert.equal((await vraagAls("", "POST", "/api/auth/registreren", { ...gegevens, toestemming: true })).statusCode, 200);
    const tweede = testPostvak.at(-1)!;
    assert.notEqual(tokenUit(tweede.tekst), tokenUit(eerste.tekst));
    assert.equal((await vraagAls("", "POST", "/api/auth/bevestigen", { token: tokenUit(eerste.tekst) })).statusCode, 400);
    const bevestigd = await vraagAls("", "POST", "/api/auth/bevestigen", { token: tokenUit(tweede.tekst) });
    assert.equal(bevestigd.statusCode, 200);
    cookieB = sessieCookie(bevestigd);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/auth/sessie")).json().gebruiker, { email: "bo@test.nl", naam: "Bo", rol: "lid", pro: false, proBron: null, rondleidingGezien: false });
    // Rondleiding: één keer afgerond, dan ook op elk ander toestel gezien.
    assert.equal((await vraagAls(cookieB, "POST", "/api/account/rondleiding-gezien")).statusCode, 200);
    assert.equal((await vraagAls(cookieB, "GET", "/api/auth/sessie")).json().gebruiker.rondleidingGezien, true);
    assert.equal((await vraagAls("", "POST", "/api/account/rondleiding-gezien")).statusCode, 401);
    // Pro rechtstreeks in de database zetten: zonder een echte Stripe-betaling is dit de enige
    // manier om B voorbij de paywall te krijgen, en de "twee accounts"-test hieronder test
    // isolatie, niet de paywall — die heeft zijn eigen test verderop.
    await prisma.gebruiker.update({ where: { email: "bo@test.nl" }, data: { pro: true } });

    // Een bestaand, bevestigd adres: zelfde antwoord, geen mail (niets te raden).
    const aantal = testPostvak.length;
    assert.equal((await vraagAls("", "POST", "/api/auth/registreren", { naam: "X", email: "ik@test.nl", wachtwoord: "iets-anders-1", toestemming: true })).statusCode, 200);
    assert.equal(testPostvak.length, aantal);
  });

  test("twee accounts: B ziet en wijzigt niets van A", async () => {
    const trainingA = await prisma.training.findFirstOrThrow({ where: { gebruikerId: ikId }, include: { oefeningen: true } });
    const toA = trainingA.oefeningen[0];
    const programmaA = await prisma.programma.findFirstOrThrow({ where: { gebruikerId: ikId, actief: true }, include: { schemas: true } });
    const schemaA = programmaA.schemas[0];
    const oefeningA = (await mijnOefening("leg_press"))!;
    const oefeningenA = await prisma.oefening.count({ where: { gebruikerId: ikId } });

    const scherm = (await vraagAls(cookieB, "GET", "/api/vandaag")).json();
    assert.equal(scherm.programma, null);
    assert.deepEqual(scherm.recent, []);
    assert.equal(scherm.gewicht.laatste, null);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/trainingen")).json().trainingen, []);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/programmas")).json().programmas, []);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/oefeningen")).json().oefeningen, []);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/herstel")).json().checks, []);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/voortgang")).json().oefeningen, []);
    assert.equal((await vraagAls(cookieB, "GET", "/api/profiel")).json().profiel.lengteCm, null);
    assert.equal((await vraagAls(cookieB, "GET", "/api/bibliotheek/Leg_Press")).json().inDatabase, null);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/voorkeuren")).json().voorkeuren.favorieten, []);

    // Alles van A is voor B "niet gevonden".
    const pogingen: [string, string, unknown?][] = [
      ["GET", `/api/trainingen/${trainingA.id}`],
      ["GET", `/api/trainingen/${trainingA.id}/fit`],
      ["PATCH", `/api/trainingen/${trainingA.id}`, { notitie: "van B" }],
      ["POST", `/api/trainingen/${trainingA.id}/afronden`],
      ["POST", `/api/trainingen/${trainingA.id}/heropenen`],
      ["DELETE", `/api/trainingen/${trainingA.id}`],
      ["PUT", `/api/trainingen/${trainingA.id}/oefeningen/${toA.id}/sets/1`, { gewicht: 1, reps: 1, rir: null, pijn: null }],
      ["DELETE", `/api/trainingen/${trainingA.id}/oefeningen/${toA.id}/sets/1`],
      ["PATCH", `/api/trainingen/${trainingA.id}/oefeningen/${toA.id}/wissel`, { oefeningId: null }],
      ["PATCH", `/api/oefeningen/${oefeningA.id}`, { naam: "Gekaapt" }],
      ["PUT", `/api/schemas/${schemaA.id}`, { oefeningen: [] }],
      ["POST", "/api/trainingen", { schemaId: schemaA.id }],
      ["POST", `/api/programmas/${programmaA.id}/activeren`],
      ["POST", `/api/programmas/${programmaA.id}/deload`, { aan: true }],
      ["GET", `/api/programmas/${programmaA.id}/bestand`],
      ["PUT", "/api/planning/1", { schemaId: schemaA.id }],
      ["POST", "/api/bibliotheek/Face_Pull/toevoegen", { schemaId: schemaA.id }],
    ];
    for (const [methode, url, body] of pogingen) {
      assert.equal((await vraagAls(cookieB, methode, url, body)).statusCode, 404, `${methode} ${url}`);
    }

    // Eigen gewicht en herstelcheck op dezelfde dag als A: twee aparte rijen.
    const { vandaag } = await import("../src/datum.js");
    const gewichtA = await prisma.lichaamsgewicht.findFirst({ where: { gebruikerId: ikId }, orderBy: { datum: "desc" } });
    assert.equal((await vraagAls(cookieB, "PUT", `/api/lichaamsgewicht/${vandaag()}`, { gewicht: 70 })).statusCode, 200);
    assert.equal((await vraagAls(cookieB, "PUT", `/api/herstel/${vandaag()}`, { slaap: 5, spierpijn: 1, energie: 5, pijn: 1 })).statusCode, 200);
    assert.deepEqual((await vraagAls(cookieB, "GET", "/api/lichaamsgewicht")).json().metingen.map((m: any) => m.gewicht), [70]);
    const gewichtANa = await prisma.lichaamsgewicht.findFirst({ where: { gebruikerId: ikId }, orderBy: { datum: "desc" } });
    assert.deepEqual(gewichtANa, gewichtA);
    assert.equal((await vraag("GET", "/api/herstel")).json().checks[0].slaap, 2, "A's herstelcheck blijft");

    // B laadt hetzelfde programma in: eigen oefeningen met dezelfde sleutels, A blijft actief.
    const imp = await vraagAls(cookieB, "POST", "/api/programmas/import", { bestand: PROGRAMMA, activeren: true });
    assert.equal(imp.statusCode, 200, JSON.stringify(imp.json()));
    const legB = await prisma.oefening.findFirstOrThrow({ where: { sleutel: "leg_press", NOT: { gebruikerId: ikId } } });
    assert.notEqual(legB.id, oefeningA.id);
    assert.equal(await prisma.oefening.count({ where: { gebruikerId: ikId } }), oefeningenA);
    assert.equal((await prisma.programma.findUniqueOrThrow({ where: { id: programmaA.id } })).actief, true);
    assert.match((await vraagAls(cookieB, "GET", "/api/vandaag")).json().programma.naam, /Benen/);
    assert.notEqual((await vraag("GET", "/api/vandaag")).json().programma.id, (await vraagAls(cookieB, "GET", "/api/vandaag")).json().programma.id);
  });

  test("wachtwoord vergeten: resetmail, nieuw wachtwoord, oude sessies vervallen", async () => {
    const { testPostvak } = await import("../src/mailer.js");
    const aantal = testPostvak.length;
    assert.equal((await vraagAls("", "POST", "/api/auth/wachtwoord-vergeten", { email: "niemand@test.nl" })).statusCode, 200);
    assert.equal(testPostvak.length, aantal, "geen mail naar een onbekend adres");
    assert.equal((await vraagAls("", "POST", "/api/auth/wachtwoord-vergeten", { email: "bo@test.nl" })).statusCode, 200);
    const mail = testPostvak.at(-1)!;
    assert.match(mail.tekst, /wachtwoord-resetten\.html\?token=/);
    const kort = await vraagAls("", "POST", "/api/auth/wachtwoord-resetten", { token: tokenUit(mail.tekst), wachtwoord: "kort" });
    assert.equal(kort.statusCode, 400);
    const reset = await vraagAls("", "POST", "/api/auth/wachtwoord-resetten", { token: tokenUit(mail.tekst), wachtwoord: "bo-nieuw-wachtwoord" });
    assert.equal(reset.statusCode, 200);
    assert.equal((await vraagAls(cookieB, "GET", "/api/vandaag")).statusCode, 401, "oude sessie vervallen");
    cookieB = sessieCookie(reset);
    assert.equal((await vraagAls(cookieB, "GET", "/api/vandaag")).statusCode, 200);
    assert.equal((await vraagAls("", "POST", "/api/auth/wachtwoord-resetten", { token: tokenUit(mail.tekst), wachtwoord: "nog-een-keer-1" })).statusCode, 400);
    assert.equal((await vraagAls("", "POST", "/api/auth/inloggen", { email: "bo@test.nl", wachtwoord: "bo-wachtwoord-1" })).statusCode, 401);
  });

  test("wachtwoord wijzigen: andere apparaten uitgelogd, dit apparaat niet", async () => {
    const telefoon = sessieCookie(await vraagAls("", "POST", "/api/auth/inloggen", { email: "bo@test.nl", wachtwoord: "bo-nieuw-wachtwoord" }));
    const laptop = sessieCookie(await vraagAls("", "POST", "/api/auth/inloggen", { email: "bo@test.nl", wachtwoord: "bo-nieuw-wachtwoord" }));
    const res = await vraagAls(telefoon, "POST", "/api/auth/wachtwoord", { huidig: "bo-nieuw-wachtwoord", nieuw: "bo-derde-wachtwoord" });
    assert.equal(res.statusCode, 200);
    assert.equal((await vraagAls(laptop, "GET", "/api/vandaag")).statusCode, 401);
    cookieB = sessieCookie(res);
    assert.equal((await vraagAls(cookieB, "GET", "/api/vandaag")).statusCode, 200);
  });

  test("Beheer: alleen het eigenaarsaccount ziet /api/admin/overzicht", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    const zus = await prisma.gebruiker.create({
      data: {
        email: "zus@test.nl",
        naam: "Zus",
        wachtwoordHash: await hashWachtwoord("zus-wachtwoord-1"),
        rol: "lid",
        emailBevestigdOp: new Date(),
      },
    });
    const ingelogd = await vraagAls("", "POST", "/api/auth/inloggen", { email: "zus@test.nl", wachtwoord: "zus-wachtwoord-1" });
    const cookieZus = sessieCookie(ingelogd);
    assert.equal((await vraagAls(cookieZus, "GET", "/api/admin/overzicht")).statusCode, 403);

    const overzicht = (await vraag("GET", "/api/admin/overzicht")).json();
    assert.ok(overzicht.totaal >= 1);
    assert.equal(typeof overzicht.bevestigd, "number");
    assert.ok(overzicht.recent.some((r: { email: string }) => r.email === "zus@test.nl"));

    // Pro cadeau geven en weer intrekken; een lid mag dat niet zelf.
    assert.equal((await vraagAls(cookieZus, "PATCH", `/api/admin/gebruikers/${zus.id}/pro`, { pro: true })).statusCode, 403);
    assert.equal((await vraag("PATCH", `/api/admin/gebruikers/${zus.id}/pro`, { pro: true })).statusCode, 200);
    let rij = await prisma.gebruiker.findUniqueOrThrow({ where: { id: zus.id } });
    assert.equal(rij.pro, true);
    assert.equal(rij.proBron, "handmatig");
    assert.equal((await vraag("GET", "/api/admin/overzicht")).json().proCadeau, 1);
    assert.equal((await vraag("PATCH", `/api/admin/gebruikers/${zus.id}/pro`, { pro: false })).statusCode, 200);
    rij = await prisma.gebruiker.findUniqueOrThrow({ where: { id: zus.id } });
    assert.equal(rij.pro, false);
    assert.equal(rij.proBron, null);

    // Betaald Pro (geen proBron) trekt het beheer nooit in.
    await prisma.gebruiker.update({ where: { id: zus.id }, data: { pro: true, proBron: null } });
    const weigering = await vraag("PATCH", `/api/admin/gebruikers/${zus.id}/pro`, { pro: false });
    assert.equal(weigering.statusCode, 409);
    assert.equal((await prisma.gebruiker.findUniqueOrThrow({ where: { id: zus.id } })).pro, true);

    await prisma.gebruiker.delete({ where: { id: zus.id } });
  });

  test("Pro cadeau op e-mailadres: klaargezet, en pas ingewisseld bij bevestigen", async () => {
    const { testPostvak } = await import("../src/mailer.js");
    const klaar = await vraag("POST", "/api/admin/pro-uitnodigingen", { email: "Fee@Test.nl" });
    assert.equal(klaar.json().status, "klaargezet");
    assert.ok((await vraag("GET", "/api/admin/overzicht")).json().uitnodigingen.some((u: { email: string }) => u.email === "fee@test.nl"));

    await vraagAls("", "POST", "/api/auth/registreren", { naam: "Fee", email: "fee@test.nl", wachtwoord: "fee-wachtwoord-1", toestemming: true });
    // Aangemeld maar nog niet bevestigd: nog geen Pro.
    assert.equal((await prisma.gebruiker.findUniqueOrThrow({ where: { email: "fee@test.nl" } })).pro, false);

    const bevestig = await vraagAls("", "POST", "/api/auth/bevestigen", { token: tokenUit(testPostvak.at(-1)!.tekst) });
    assert.equal(bevestig.statusCode, 200);
    const fee = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "fee@test.nl" } });
    assert.equal(fee.pro, true);
    assert.equal(fee.proBron, "handmatig");
    const rij = await prisma.proUitnodiging.findUniqueOrThrow({ where: { email: "fee@test.nl" } });
    assert.ok(rij.ingewisseldOp);
    assert.ok(!(await vraag("GET", "/api/admin/overzicht")).json().uitnodigingen.some((u: { email: string }) => u.email === "fee@test.nl"));

    // Een bevestigd account zonder Pro krijgt het meteen; een account met Pro wordt geweigerd.
    await prisma.gebruiker.update({ where: { id: fee.id }, data: { pro: false, proBron: null } });
    assert.equal((await vraag("POST", "/api/admin/pro-uitnodigingen", { email: "fee@test.nl" })).json().status, "toegekend");
    assert.equal((await vraag("POST", "/api/admin/pro-uitnodigingen", { email: "fee@test.nl" })).statusCode, 409);

    // Intrekken van een klaargezet cadeau: daarna wisselt bevestigen niets meer in.
    await vraag("POST", "/api/admin/pro-uitnodigingen", { email: "gijs@test.nl" });
    const gijs = await prisma.proUitnodiging.findUniqueOrThrow({ where: { email: "gijs@test.nl" } });
    assert.equal((await vraag("POST", `/api/admin/pro-uitnodigingen/${gijs.id}/intrekken`)).statusCode, 200);
    await vraagAls("", "POST", "/api/auth/registreren", { naam: "Gijs", email: "gijs@test.nl", wachtwoord: "gijs-wachtwoord-1", toestemming: true });
    await vraagAls("", "POST", "/api/auth/bevestigen", { token: tokenUit(testPostvak.at(-1)!.tekst) });
    assert.equal((await prisma.gebruiker.findUniqueOrThrow({ where: { email: "gijs@test.nl" } })).pro, false);

    // Bevestigen door de eigenaar, voor wie de mail niet kreeg: wisselt ook een cadeau in.
    await vraag("POST", "/api/admin/pro-uitnodigingen", { email: "hans@test.nl" });
    await vraagAls("", "POST", "/api/auth/registreren", { naam: "Hans", email: "hans@test.nl", wachtwoord: "hans-wachtwoord-1", toestemming: true });
    const hans = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "hans@test.nl" } });
    assert.equal((await vraag("POST", `/api/admin/gebruikers/${hans.id}/bevestigen`)).statusCode, 200);
    const hansNa = await prisma.gebruiker.findUniqueOrThrow({ where: { id: hans.id } });
    assert.ok(hansNa.emailBevestigdOp);
    assert.equal(hansNa.pro, true);
    assert.equal((await vraagAls("", "POST", "/api/auth/inloggen", { email: "hans@test.nl", wachtwoord: "hans-wachtwoord-1" })).statusCode, 200);

    await prisma.gebruiker.deleteMany({ where: { email: { in: ["fee@test.nl", "gijs@test.nl", "hans@test.nl"] } } });

    // Wie Pro als cadeau heeft, kan dat niet inruilen voor Pro via ACCRD: dan zou de cron het
    // later intrekken. De server weigert dat voordat hij ACCRD ook maar vraagt.
    // Met de al ingelogde Bo, niet met een nieuwe login: de inloglimiet (10 per kwartier) telt
    // over de hele testreeks, en een extra login laat een latere test op 429 stuklopen.
    const bo = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "bo@test.nl" } });
    await prisma.gebruiker.update({ where: { id: bo.id }, data: { pro: true, proBron: "handmatig" } });
    const claim = await vraagAls(cookieB, "POST", "/api/account/kruisproduct-claim", { kvkNummer: "1234 5678", code: "K7QM-3XHP" });
    assert.equal(claim.statusCode, 409);
    assert.equal(claim.json().errorCode, "AL_PRO");
    assert.equal((await prisma.gebruiker.findUniqueOrThrow({ where: { id: bo.id } })).proBron, "handmatig");
    await prisma.gebruiker.update({ where: { id: bo.id }, data: { pro: bo.pro, proBron: bo.proBron } });

    // Mailstatus: zonder SMTP_HOST zichtbaar "niet ingesteld", en de testknop zegt dat ook.
    assert.equal((await vraag("GET", "/api/admin/mail")).json().ingesteld, false);
    assert.equal((await vraag("POST", "/api/admin/mail/test", { naar: "test-abc@srv1.mail-tester.com" })).statusCode, 503);
    assert.equal((await vraag("POST", "/api/admin/mail/test", { naar: "geen-adres" })).statusCode, 400);
  });

  test("Pro-paywall: bibliotheek en schema op maat alleen voor Pro-leden", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    const cas = await prisma.gebruiker.create({
      data: {
        email: "cas@test.nl",
        naam: "Cas",
        wachtwoordHash: await hashWachtwoord("cas-wachtwoord-1"),
        rol: "lid",
        emailBevestigdOp: new Date(),
      },
    });
    const ingelogd = await vraagAls("", "POST", "/api/auth/inloggen", { email: "cas@test.nl", wachtwoord: "cas-wachtwoord-1" });
    const cookieCas = sessieCookie(ingelogd);

    // Zonder Pro: de bibliotheek, de uitleg en het schema op maat zijn gratis.
    assert.equal((await vraagAls(cookieCas, "GET", "/api/bibliotheek")).statusCode, 200);
    const detail = await vraagAls(cookieCas, "GET", "/api/bibliotheek/Leg_Press");
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().oefening.uitlegTaal, "nl");
    assert.notEqual((await vraagAls(cookieCas, "POST", "/api/bibliotheek/Leg_Press/toevoegen", { schemaId: "iets" })).statusCode, 402);
    assert.equal((await vraagAls(cookieCas, "POST", "/api/voorstel")).statusCode, 200);
    assert.equal((await vraagAls(cookieCas, "GET", "/api/voorkeuren")).statusCode, 200);

    // Pro wordt alleen door de Stripe-webhook gezet (zie entitlementsPro.ts) — hier direct in de
    // database, want er is geen echte Stripe-omgeving in deze test.
    await prisma.gebruiker.update({ where: { id: cas.id }, data: { pro: true } });
    assert.equal((await vraagAls(cookieCas, "GET", "/api/bibliotheek")).statusCode, 200);
    assert.equal((await vraagAls(cookieCas, "POST", "/api/voorstel")).statusCode, 200);

    // Het eigenaarsaccount (A, admin) is altijd Pro, zonder dat er ooit `pro: true` voor staat.
    assert.equal((await prisma.gebruiker.findUniqueOrThrow({ where: { id: ikId } })).pro, false);
    assert.equal((await vraag("GET", "/api/bibliotheek")).statusCode, 200);
    assert.equal((await vraag("GET", "/api/auth/sessie")).json().gebruiker.pro, true);

    await prisma.gebruiker.delete({ where: { id: cas.id } });
  });

  test("gratis account: standaardschema zonder Pro, meteen actief, opnieuw kiezen werkt het bij", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    const dirk = await prisma.gebruiker.create({
      data: { email: "dirk@test.nl", naam: "Dirk", wachtwoordHash: await hashWachtwoord("dirk-wachtwoord-1"), emailBevestigdOp: new Date() },
    });
    const cookieDirk = sessieCookie(await vraagAls("", "POST", "/api/auth/inloggen", { email: "dirk@test.nl", wachtwoord: "dirk-wachtwoord-1" }));
    assert.equal((await vraagAls(cookieDirk, "GET", "/api/vandaag")).json().programma, null);
    assert.equal((await vraagAls(cookieDirk, "POST", "/api/voorstel")).statusCode, 200, "op maat is gratis");

    for (const dagen of [1, 5, "3"]) {
      assert.equal((await vraagAls(cookieDirk, "POST", "/api/standaardschema", { dagenPerWeek: dagen })).statusCode, 400, `dagen ${dagen}`);
    }
    const drie = await vraagAls(cookieDirk, "POST", "/api/standaardschema", { dagenPerWeek: 3 });
    assert.equal(drie.statusCode, 200, JSON.stringify(drie.json()));
    assert.equal(drie.json().naam, "Standaard: Per spiergroep, 3×");
    const scherm = (await vraagAls(cookieDirk, "GET", "/api/vandaag")).json();
    assert.equal(scherm.programma.naam, "Standaard: Per spiergroep, 3×");
    assert.equal(scherm.volgendeSchema.code, "A");
    assert.equal(scherm.schemas.length, 3);

    // Andere dagen: hetzelfde programma bijgewerkt, geen tweede.
    assert.equal((await vraagAls(cookieDirk, "POST", "/api/standaardschema", { dagenPerWeek: 4 })).statusCode, 200);
    const programmas = (await vraagAls(cookieDirk, "GET", "/api/programmas")).json().programmas;
    assert.equal(programmas.length, 1);
    assert.equal(programmas[0].naam, "Standaard: Per spiergroep, 4×");
    assert.equal(programmas[0].schemas.length, 4);
    // Alleen van Dirk: A's programma's zijn niet geraakt.
    assert.ok((await prisma.programma.count({ where: { gebruikerId: ikId } })) >= 1);
    assert.equal((await prisma.programma.findFirstOrThrow({ where: { gebruikerId: ikId, actief: true } })).sleutel !== "standaard", true);

    await vraagAls(cookieDirk, "DELETE", "/api/account", { wachtwoord: "dirk-wachtwoord-1" });
    assert.equal(await prisma.gebruiker.count({ where: { id: dirk.id } }), 0);
  });

  test("kruisproduct-Pro v2: een actief ACCRD-account geeft gratis Pro op kvk-nummer, nooit automatisch bij bevestigen", async () => {
    // Nep-ACCRD: toegekend voor kvk 11112222, al_gekozen (cmmnty) voor 33334444, anders niet_actief.
    const http = await import("node:http");
    const nepAccrd = http.createServer((req, res) => {
      const juisteSleutel = req.headers["x-luzex-intern-sleutel"] === "test-sleutel";
      res.setHeader("content-type", "application/json");
      if (!juisteSleutel) {
        res.statusCode = 401;
        res.end(JSON.stringify({ errorCode: "ONGELDIGE_SLEUTEL" }));
        return;
      }
      let body = "";
      req.on("data", (stuk) => (body += stuk));
      req.on("end", () => {
        const data = body ? JSON.parse(body) : {};
        if (data.code !== "K7QM-3XHP") {
          res.end(JSON.stringify({ status: "niet_actief" }));
        } else if (data.kvkNummer === "33334444" && !data.wisselen) {
          res.end(JSON.stringify({ status: "al_gekozen", huidigeKeuze: "cmmnty" }));
        } else if (data.kvkNummer === "11112222" || (data.kvkNummer === "33334444" && data.wisselen)) {
          res.end(JSON.stringify({ status: "toegekend" }));
        } else {
          res.end(JSON.stringify({ status: "niet_actief" }));
        }
      });
    });
    await new Promise<void>((resolve) => nepAccrd.listen(0, resolve));
    const poort = (nepAccrd.address() as import("node:net").AddressInfo).port;
    process.env.ACCRD_INTERN_URL = `http://127.0.0.1:${poort}`;
    process.env.LUZEX_INTERN_SLEUTEL = "test-sleutel";

    try {
      const { testPostvak } = await import("../src/mailer.js");
      await vraagAls("", "POST", "/api/auth/registreren", {
        naam: "Daan",
        email: "Daan@Test.nl",
        wachtwoord: "daan-wachtwoord-1",
        toestemming: true,
      });
      const mail = testPostvak.at(-1)!;
      const bevestig = await vraagAls("", "POST", "/api/auth/bevestigen", { token: tokenUit(mail.tekst) });
      assert.equal(bevestig.statusCode, 200);
      const cookieDaan = sessieCookie(bevestig);

      // Bevestigen alléén kent nooit meer automatisch Pro toe — dat is nu altijd een expliciete claim.
      assert.equal((await vraagAls(cookieDaan, "GET", "/api/auth/sessie")).json().gebruiker.pro, false);

      // Een kvk-nummer dat niet aan een actief ACCRD-account hangt: afgewezen, geen Pro.
      const nietActief = await vraagAls(cookieDaan, "POST", "/api/account/kruisproduct-claim", { kvkNummer: "00000000", code: "K7QM-3XHP" });
      assert.equal(nietActief.statusCode, 400);
      assert.equal(nietActief.json().errorCode, "NIET_ACTIEF");

      // Het juiste (openbare) KvK-nummer met een verkeerde koppelcode: afgewezen, geen Pro.
      const verkeerdeCode = await vraagAls(cookieDaan, "POST", "/api/account/kruisproduct-claim", { kvkNummer: "33334444", wisselen: true, code: "AAAA-BBBB" });
      assert.equal(verkeerdeCode.statusCode, 400);
      assert.equal(verkeerdeCode.json().errorCode, "NIET_ACTIEF");

      // Een kvk-nummer dat al CMMNTY gekozen heeft: zonder wisselen geweigerd met de huidige keuze.
      const algekozen = await vraagAls(cookieDaan, "POST", "/api/account/kruisproduct-claim", { kvkNummer: "33334444", code: "K7QM-3XHP" });
      assert.equal(algekozen.statusCode, 409);
      assert.equal(algekozen.json().huidigeKeuze, "cmmnty");
      assert.equal((await vraagAls(cookieDaan, "GET", "/api/auth/sessie")).json().gebruiker.pro, false);

      // Expliciet wisselen: nu wel toegekend.
      const wissel = await vraagAls(cookieDaan, "POST", "/api/account/kruisproduct-claim", { kvkNummer: "33334444", wisselen: true, code: "K7QM-3XHP" });
      assert.equal(wissel.statusCode, 200);

      const sessie = (await vraagAls(cookieDaan, "GET", "/api/auth/sessie")).json().gebruiker;
      assert.equal(sessie.pro, true);
      assert.equal(sessie.proBron, "accrd");
      assert.equal((await vraagAls(cookieDaan, "GET", "/api/bibliotheek")).statusCode, 200);

      const daan = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "daan@test.nl" } });
      assert.equal(daan.proBron, "accrd");
      assert.equal(daan.kruisproductKvkNummer, "33334444");
      await prisma.gebruiker.delete({ where: { id: daan.id } });
    } finally {
      delete process.env.ACCRD_INTERN_URL;
      delete process.env.LUZEX_INTERN_SLEUTEL;
      await new Promise((resolve) => nepAccrd.close(resolve));
    }
  });

  test("Koppel met ACCRD: start zet een state-cookie, afronden wisselt het token alleen met die state in", async () => {
    const http = await import("node:http");
    let verwachteState = "";
    const nepAccrd = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const { token, state, product } = JSON.parse(body || "{}");
        const goed = req.headers["x-luzex-intern-sleutel"] === "test-sleutel" && token === "goed-token-0123456789abcdef" && state === verwachteState && product === "rslnt";
        res.end(JSON.stringify(goed ? { status: "toegekend", kvkNummer: "77778888" } : { status: "ongeldig" }));
      });
    });
    await new Promise<void>((resolve) => nepAccrd.listen(0, resolve));
    process.env.ACCRD_INTERN_URL = `http://127.0.0.1:${(nepAccrd.address() as import("node:net").AddressInfo).port}`;
    process.env.LUZEX_INTERN_SLEUTEL = "test-sleutel";
    // Bo kan hier al Pro hebben uit een eerdere test; even gratis zetten en daarna terugzetten.
    const boVoor = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "bo@test.nl" } });
    await prisma.gebruiker.update({ where: { id: boVoor.id }, data: { pro: false, proBron: null } });
    try {
      assert.equal((await vraagAls(cookieB, "GET", "/api/account/kruisproduct-koppelen")).json().beschikbaar, true);
      const start = await vraagAls(cookieB, "POST", "/api/account/kruisproduct-koppelen/start");
      assert.equal(start.statusCode, 200);
      const url = new URL(start.json().url);
      assert.equal(url.searchParams.get("product"), "rslnt");
      verwachteState = url.searchParams.get("state")!;
      const stateCookie = start.cookies.find((c) => c.name === "kruisproduct_state")!;
      assert.equal(stateCookie.value, verwachteState);

      const zonderCookie = await vraagAls(cookieB, "POST", "/api/account/kruisproduct-koppelen/afronden", { token: "goed-token-0123456789abcdef", state: verwachteState });
      assert.equal(zonderCookie.json().errorCode, "KOPPELING_VERLOPEN");

      const goed = await vraagAls(`${cookieB}; kruisproduct_state=${stateCookie.value}`, "POST", "/api/account/kruisproduct-koppelen/afronden", { token: "goed-token-0123456789abcdef", state: verwachteState });
      assert.equal(goed.statusCode, 200);
      const bo = await prisma.gebruiker.findUniqueOrThrow({ where: { email: "bo@test.nl" } });
      assert.equal(bo.pro, true);
      assert.equal(bo.proBron, "accrd");
      assert.equal(bo.kruisproductKvkNummer, "77778888");
    } finally {
      await prisma.gebruiker.update({ where: { id: boVoor.id }, data: { pro: boVoor.pro, proBron: boVoor.proBron, kruisproductKvkNummer: boVoor.kruisproductKvkNummer } });
      delete process.env.ACCRD_INTERN_URL;
      delete process.env.LUZEX_INTERN_SLEUTEL;
      await new Promise((resolve) => nepAccrd.close(resolve));
    }
  });

  /** Een sessiecookie zonder in te loggen: de inlogroute heeft een rate limit per IP, en alle tests delen er één. */
  const sessieVoor = async (email: string) => {
    const { maakSessieToken } = await import("../src/auth.js");
    const { COOKIE_NAME } = await import("../src/plugins/requireAuth.js");
    const g = await prisma.gebruiker.findUniqueOrThrow({ where: { email } });
    return `${COOKIE_NAME}=${maakSessieToken({ gebruikerId: g.id, email: g.email, versie: g.sessieVersie })}`;
  };

  test("weekplanner: een nieuw schema staat meteen over de week verdeeld; dagen, tijden en de agendalink", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    await prisma.gebruiker.create({
      data: { email: "fien@test.nl", naam: "Fien", wachtwoordHash: await hashWachtwoord("fien-wachtwoord-1"), emailBevestigdOp: new Date() },
    });
    const fien = await sessieVoor("fien@test.nl");
    assert.equal((await vraagAls(fien, "POST", "/api/standaardschema", { dagenPerWeek: 3 })).statusCode, 200);

    let plan = (await vraagAls(fien, "GET", "/api/planning")).json();
    // Ma/wo/vr, met de eerste training op de eerstvolgende van die dagen (vandaag meegerekend).
    const { verdeelVanaf, weekdagVan } = await import("../src/planning.js");
    const { vandaag: nu } = await import("../src/datum.js");
    const verwacht: (string | null)[] = [null, null, null, null, null, null, null];
    for (const { weekdag, schema } of verdeelVanaf(["Borst, schouders en triceps", "Rug en biceps", "Benen en buik"], [1, 3, 5], weekdagVan(nu()))) verwacht[weekdag - 1] = schema;
    assert.deepEqual(plan.dagen.map((d: any) => d.training), verwacht);
    assert.equal(plan.agenda.actief, false);
    const benen = plan.schemas.find((x: any) => x.naam === "Benen en buik");

    // Benen naar woensdag om half acht, maandag rust.
    assert.equal((await vraagAls(fien, "PUT", "/api/planning/3", { schemaId: benen.id, tijd: "07:30" })).statusCode, 200);
    assert.equal((await vraagAls(fien, "PUT", "/api/planning/1", { schemaId: null })).statusCode, 200);
    assert.equal((await vraagAls(fien, "PUT", "/api/planning/8", { schemaId: benen.id })).statusCode, 400);
    assert.equal((await vraagAls(fien, "PUT", "/api/planning/2", { schemaId: benen.id, tijd: "25:00" })).statusCode, 400);
    const vreemd = await prisma.schema.findFirstOrThrow({ where: { programma: { gebruikerId: ikId } } });
    assert.equal((await vraagAls(fien, "PUT", "/api/planning/2", { schemaId: vreemd.id })).statusCode, 404);
    plan = (await vraagAls(fien, "GET", "/api/planning")).json();
    assert.deepEqual(plan.dagen.map((d: any) => d.training), [null, null, "Benen en buik", null, verwacht[4], null, null]);
    assert.equal(plan.dagen[2].tijd, "07:30");

    // Vandaag volgt de planning: wat vandaag gepland staat, of anders de eerstvolgende dag.
    const scherm = (await vraagAls(fien, "GET", "/api/vandaag")).json();
    assert.ok(scherm.planning);
    // Staat er vandaag iets gepland, dan is dat aan de beurt; anders de volgende in de rotatie.
    if (scherm.planning.vandaag) assert.equal(scherm.volgendeSchema.id, scherm.planning.vandaag.schemaId);
    else assert.ok(scherm.planning.volgende);

    // Agenda-abonnement: zonder inloggen, alleen met de geheime link.
    const link = (await vraagAls(fien, "POST", "/api/agenda")).json();
    assert.match(link.webcal, /^webcal:\/\/.+\/api\/agenda\/[A-Za-z0-9_-]{20,}\.ics$/);
    const pad = new URL(link.https).pathname;
    const feed = await app.inject({ method: "GET", url: pad });
    assert.equal(feed.statusCode, 200);
    assert.match(String(feed.headers["content-type"]), /^text\/calendar/);
    assert.equal(feed.body.match(/BEGIN:VEVENT/g)?.length, 2);
    assert.ok(feed.body.includes("RRULE:FREQ=WEEKLY;BYDAY=WE"));
    assert.ok(/DTSTART;TZID=Europe\/Amsterdam:\d{8}T073000/.test(feed.body));
    assert.ok(feed.body.includes("SUMMARY:Training: Benen en buik"));
    assert.equal((await vraagAls(fien, "GET", "/api/planning")).json().agenda.actief, true);
    // Een nieuwe link maakt de oude dood; intrekken maakt alles dood.
    const nieuw = (await vraagAls(fien, "POST", "/api/agenda")).json();
    assert.equal((await app.inject({ method: "GET", url: pad })).statusCode, 404);
    assert.equal((await vraagAls(fien, "DELETE", "/api/agenda")).statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url: new URL(nieuw.https).pathname })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url: "/api/agenda/kort.ics" })).statusCode, 404);

    // Opnieuw verdelen, en de planning zit in je gegevensexport.
    assert.equal((await vraagAls(fien, "POST", "/api/planning/standaard")).statusCode, 200);
    plan = (await vraagAls(fien, "GET", "/api/planning")).json();
    assert.deepEqual(plan.dagen.map((d: any) => Boolean(d.training)), [true, false, true, false, true, false, false]);
    assert.equal((await vraagAls(fien, "GET", "/api/account/export")).json().weekplanning.length, 3);
  });

  test("duurschema (gratis): voorstel, starten om je krachtdagen heen, afvinken, agenda, alleen van jezelf", async () => {
    const { vandaag } = await import("../src/datum.js");
    const { weekdagVan } = await import("../src/planning.js");
    const fien = await sessieVoor("fien@test.nl");
    const keuze = { sport: "hardlopen", doel: "afstand", afstand: 5, niveau: "beginner", dagenPerWeek: 3 };

    let info = (await vraagAls(fien, "GET", "/api/duurschema")).json();
    assert.equal(info.schema, null);
    assert.deepEqual(info.kracht.alle.sort(), [1, 3, 5]);

    // Een voorbeeld slaat niets op; ongeldige keuzes geven een nette fout.
    const voorstel = (await vraagAls(fien, "POST", "/api/duurschema/voorstel", keuze)).json();
    assert.equal(voorstel.schema.weken.length, 10);
    assert.equal(voorstel.dagen.length, 3);
    assert.ok(voorstel.dagen.every((d: number) => ![1, 3, 5].includes(d)), "niet op krachtdagen als er ruimte is");
    assert.equal((await vraagAls(fien, "POST", "/api/duurschema/voorstel", { ...keuze, afstand: 21.1 })).statusCode, 400);
    assert.equal((await vraagAls(fien, "POST", "/api/duurschema/voorstel", { ...keuze, sport: "roeien" })).statusCode, 400);
    assert.equal((await vraagAls(fien, "GET", "/api/duurschema")).json().schema, null);

    assert.equal((await vraagAls(fien, "PUT", "/api/duurschema", keuze)).statusCode, 200);
    info = (await vraagAls(fien, "GET", "/api/duurschema")).json();
    assert.equal(info.week, 1);
    assert.deepEqual(info.instellingen.dagen, voorstel.dagen);

    // Dagen wijzigen: precies zoveel als je koos, met vandaag erbij om af te vinken.
    const dag = vandaag();
    const nu = weekdagVan(dag);
    const dagen = [nu, ...[1, 2, 3, 4, 5, 6, 7].filter((d) => d !== nu).slice(0, 2)];
    assert.equal((await vraagAls(fien, "PUT", "/api/duurschema/dagen", { dagen: dagen.slice(0, 2) })).statusCode, 400);
    assert.equal((await vraagAls(fien, "PUT", "/api/duurschema/dagen", { dagen, tijd: "06:45" })).statusCode, 200);
    const scherm = (await vraagAls(fien, "GET", "/api/vandaag")).json();
    assert.equal(scherm.duur.datum, dag);
    assert.equal(scherm.duur.gedaan, false);
    assert.equal(scherm.duur.tijd, "06:45");

    // Afvinken wordt een duurtraining, één keer; een dag zonder sessie of in de toekomst kan niet.
    assert.equal((await vraagAls(fien, "POST", "/api/duurschema/gedaan", { datum: dag })).statusCode, 200);
    assert.equal((await vraagAls(fien, "POST", "/api/duurschema/gedaan", { datum: dag })).statusCode, 200);
    const gelogd = await prisma.duurtraining.findMany({ where: { gebruiker: { email: "fien@test.nl" } } });
    assert.equal(gelogd.length, 1);
    assert.equal(gelogd[0].soort, "hardlopen");
    assert.equal((await vraagAls(fien, "GET", "/api/vandaag")).json().duur.gedaan, true);
    const morgen = new Date(Date.parse(`${dag}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
    assert.equal((await vraagAls(fien, "POST", "/api/duurschema/gedaan", { datum: morgen })).statusCode, 400);

    // Op Je week en in de agenda (losse afspraken voor 8 weken).
    const plan = (await vraagAls(fien, "GET", "/api/planning")).json();
    assert.equal(plan.duurschema, true);
    assert.equal(plan.dagen.filter((d: any) => d.duur).length, 3);
    const link = (await vraagAls(fien, "POST", "/api/agenda")).json();
    const feed = (await app.inject({ method: "GET", url: new URL(link.https).pathname })).body;
    assert.equal(feed.match(/UID:duur-/g)?.length, 24);
    assert.ok(feed.includes(`UID:duur-${dag}@rslnt`));
    await vraagAls(fien, "DELETE", "/api/agenda");

    // Een ander ziet en raakt niets van Fien.
    assert.equal((await vraag("GET", "/api/duurschema")).json().schema, null);
    assert.equal((await vraag("POST", "/api/duurschema/gedaan", { datum: dag })).statusCode, 404);
    assert.equal((await vraag("PUT", "/api/duurschema/dagen", { dagen })).statusCode, 404);
    assert.equal((await vraag("DELETE", "/api/duurschema")).statusCode, 200);
    assert.ok((await vraagAls(fien, "GET", "/api/duurschema")).json().schema);

    // In je export, en stoppen.
    assert.equal((await vraagAls(fien, "GET", "/api/account/export")).json().duurschema.sport, "hardlopen");
    assert.equal((await vraagAls(fien, "DELETE", "/api/duurschema")).statusCode, 200);
    assert.equal((await vraagAls(fien, "GET", "/api/duurschema")).json().schema, null);
    assert.equal((await vraagAls(fien, "GET", "/api/vandaag")).json().duur, null);
  });

  test("samen trainen: uitnodigen met een code, meedoen met je eigen oefeningen, elkaars voortgang, alleen voor wie meedoet", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    for (const [email, naam] of [["noor@samen.nl", "Noor de Vries"], ["lex@samen.nl", "Lex"]]) {
      await prisma.gebruiker.create({ data: { email, naam, wachtwoordHash: await hashWachtwoord("samen-wachtwoord-1"), emailBevestigdOp: new Date() } });
    }
    const fien = await sessieVoor("fien@test.nl");
    const bo = await sessieVoor("noor@samen.nl");
    const lex = await sessieVoor("lex@samen.nl");
    const plan = (await vraagAls(fien, "GET", "/api/planning")).json();
    const rug = plan.schemas.find((x: any) => x.naam === "Rug en biceps");

    // Alleen een eigen schema.
    const vreemd = await prisma.schema.findFirstOrThrow({ where: { programma: { gebruikerId: ikId } } });
    assert.equal((await vraagAls(fien, "POST", "/api/samen", { schemaId: vreemd.id })).statusCode, 404);
    const { code } = (await vraagAls(fien, "POST", "/api/samen", { schemaId: rug.id })).json();
    assert.match(code, /^[A-Z2-9]{6}$/);

    // Bo ziet wat het is, maar nog niet wie er meedoen; kleine letters en spaties in de code mogen.
    let bekeken = (await vraagAls(bo, "GET", `/api/samen/${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`)).json();
    assert.equal(bekeken.gastheer, "Fien");
    assert.equal(bekeken.naam, "Rug en biceps");
    assert.equal(bekeken.doetMee, false);
    assert.deepEqual(bekeken.deelnemers, []);
    assert.equal((await vraagAls(bo, "GET", "/api/samen/ZZZZZZ")).statusCode, 404);
    assert.equal((await vraagAls(bo, "POST", `/api/samen/${code}/start`)).statusCode, 403);

    // Bo doet mee en start: dezelfde oefeningen, als training in Bo's eigen account.
    assert.equal((await vraagAls(bo, "POST", `/api/samen/${code}/doe-mee`)).statusCode, 200);
    const boStart = (await vraagAls(bo, "POST", `/api/samen/${code}/start`)).json();
    const boTraining = await prisma.training.findUniqueOrThrow({
      where: { id: boStart.id },
      include: { gebruiker: { select: { email: true } }, schema: { include: { programma: true } }, oefeningen: { include: { oefening: true } } },
    });
    const fienSchema = await prisma.schema.findUniqueOrThrow({ where: { id: rug.id }, include: { oefeningen: { include: { oefening: true } } } });
    assert.equal(boTraining.gebruiker.email, "noor@samen.nl");
    assert.equal(boTraining.schema.naam, "Rug en biceps (samen met Fien)");
    assert.equal(boTraining.schema.programma.actief, false);
    assert.equal(boTraining.schema.inRotatie, false);
    assert.deepEqual(boTraining.oefeningen.map((o) => o.oefening.naam).sort(), fienSchema.oefeningen.map((o) => o.oefening.naam).sort());
    assert.ok(boTraining.oefeningen.every((o) => o.oefening.gebruikerId === boTraining.gebruikerId), "Bo's eigen oefeningen");
    // Nog een keer start: dezelfde training, geen tweede.
    assert.equal((await vraagAls(bo, "POST", `/api/samen/${code}/start`)).json().id, boStart.id);
    // Het verborgen programma staat niet in Bo's lijst met programma's.
    assert.equal((await vraagAls(bo, "GET", "/api/programmas")).json().programmas.length, 0);

    // Fien start haar eigen schema; samen zien ze elkaars voortgang (geen gewichten).
    const fienStart = (await vraagAls(fien, "POST", `/api/samen/${code}/start`)).json();
    assert.equal((await prisma.training.findUniqueOrThrow({ where: { id: fienStart.id } })).schemaId, rug.id);
    const eerste = boTraining.oefeningen.sort((a, b) => a.volgorde - b.volgorde)[0];
    await prisma.trainingSet.create({ data: { trainingOefeningId: eerste.id, nummer: 1, gewicht: 20, reps: 10 } });
    const live = (await vraagAls(fien, "GET", `/api/samen/training/${fienStart.id}`)).json();
    assert.deepEqual(live.deelnemers.map((d: any) => [d.naam, d.gastheer, d.status, d.ikzelf]), [["Fien", true, "bezig", true], ["Noor", false, "bezig", false]]);
    assert.equal(live.deelnemers[1].setsGedaan, 1);
    assert.equal(live.deelnemers[1].nu, eerste.oefening.naam);
    assert.ok(!JSON.stringify(live).includes('"gewicht"'));
    assert.equal((await vraagAls(bo, "GET", "/api/samen/actief")).json().samen.code, code);

    // Vol is vol (6), en wie niet meedoet ziet de lijst niet.
    for (let i = 0; i < 4; i++) {
      const u = await prisma.gebruiker.create({ data: { email: `vol${i}@samen.nl`, naam: `Vol${i}`, wachtwoordHash: "x", emailBevestigdOp: new Date() } });
      await prisma.samenDeelnemer.create({ data: { sessieId: (await prisma.samenSessie.findUniqueOrThrow({ where: { code } })).id, gebruikerId: u.id } });
    }
    assert.equal((await vraagAls(lex, "POST", `/api/samen/${code}/doe-mee`)).statusCode, 409);
    assert.deepEqual((await vraagAls(lex, "GET", `/api/samen/${code}`)).json().deelnemers, []);

    // Uitstappen kan Bo alleen voor zichzelf; Fien stopt de uitnodiging, trainingen blijven bestaan.
    assert.equal((await vraagAls(bo, "DELETE", `/api/samen/${code}`)).statusCode, 200);
    assert.equal(await prisma.samenSessie.count({ where: { code } }), 1);
    assert.equal((await vraagAls(fien, "DELETE", `/api/samen/${code}`)).statusCode, 200);
    assert.equal(await prisma.samenSessie.count({ where: { code } }), 0);
    assert.ok(await prisma.training.findUnique({ where: { id: boStart.id } }));
    assert.equal((await vraagAls(bo, "GET", `/api/samen/${code}`)).statusCode, 404);

    // Verlopen: na 12 uur kan niemand meer meedoen.
    const oud = (await vraagAls(fien, "POST", "/api/samen", { schemaId: rug.id })).json();
    await prisma.samenSessie.update({ where: { code: oud.code }, data: { geldigTot: new Date(Date.now() - 1000) } });
    assert.equal((await vraagAls(lex, "POST", `/api/samen/${oud.code}/doe-mee`)).statusCode, 404);
    assert.equal((await vraagAls(lex, "GET", `/api/samen/${oud.code}`)).json().geldig, false);
    assert.ok(Array.isArray((await vraagAls(fien, "GET", "/api/account/export")).json().samenTrainen));

    // Open trainingen netjes afsluiten voor de tests hierna.
    await prisma.training.updateMany({ where: { id: { in: [boStart.id, fienStart.id] } }, data: { status: "afgerond", afgerondOp: new Date() } });
  });

  test("wens in eigen woorden (Pro): Claude vult keuzes in, de controle in code houdt alleen echte opties", async () => {
    const { zetWensVrager } = await import("../src/wensVertalen.js");
    let gevraagd = "";
    zetWensVrager(async (tekst) => {
      gevraagd = tekst;
      return { doel: "vetverlies", ervaring: null, dagenPerWeek: 4, minutenPerTraining: 40, materiaal: ["dumbbell", "kettlebell"], blessures: ["knie"], focus: ["glutes"], doelgewicht: null, uitleg: "Afvallen, thuis, vier keer.", nietGelukt: ["Hardlopen op zondag"], extraVeld: "weg" };
    });
    try {
      const res = await vraag("POST", "/api/pro/wens", { tekst: "  Ik wil afvallen, 4x per week thuis met dumbbells en een kettlebell, knie is gevoelig  " });
      assert.equal(res.statusCode, 200);
      assert.equal(gevraagd, "Ik wil afvallen, 4x per week thuis met dumbbells en een kettlebell, knie is gevoelig");
      assert.deepEqual(res.json().keuzes, { doel: "vetverlies", dagenPerWeek: 4, minutenPerTraining: 45, materiaal: ["dumbbell", "kettlebell"], blessures: ["knie"], focus: ["glutes"] });
      assert.deepEqual(res.json().nietGelukt, ["Hardlopen op zondag"]);
      // Er wordt niets opgeslagen.
      assert.notEqual((await vraag("GET", "/api/voorkeuren")).json().voorkeuren.doel, "vetverlies");
      assert.equal((await vraag("POST", "/api/pro/wens", { tekst: "x" })).statusCode, 400);
      assert.equal((await vraag("POST", "/api/pro/wens", { tekst: "a".repeat(1001) })).statusCode, 400);
    } finally {
      zetWensVrager(null);
    }
    // Zonder sleutel op de server: netjes "kan nu niet", geen crash.
    const oud = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const res = await vraag("POST", "/api/pro/wens", { tekst: "Drie keer per week" });
      assert.equal(res.statusCode, 503);
      assert.equal(res.json().errorCode, "AI_NIET_BESCHIKBAAR");
    } finally {
      if (oud !== undefined) process.env.ANTHROPIC_API_KEY = oud;
    }
  });

  test("Pro voor gevorderden: zonder Pro 402 op elk Pro-onderdeel, de gratis basis blijft werken", async () => {
    const { hashWachtwoord } = await import("../src/auth.js");
    await prisma.gebruiker.create({
      data: { email: "eva@test.nl", naam: "Eva de Vries", wachtwoordHash: await hashWachtwoord("eva-wachtwoord-1"), emailBevestigdOp: new Date() },
    });
    const cookieEva = await sessieVoor("eva@test.nl");
    const dicht: [string, string, unknown?][] = [
      ["GET", "/api/pro/analyse"],
      ["GET", "/api/pro/vandaag"],
      ["GET", "/api/pro/periodisering"],
      ["PUT", "/api/pro/periodisering", { doel: "kracht", start: "2026-11-04" }],
      ["DELETE", "/api/pro/periodisering"],
      ["GET", "/api/pro/duur"],
      ["POST", "/api/pro/duur", { datum: "2026-11-01", soort: "hardlopen", minuten: 30, intensiteit: "rustig" }],
      ["GET", "/api/pro/pijn"],
      ["POST", "/api/pro/pijn/notities", { datum: "2026-11-01", plek: "knie", ernst: 3 }],
      ["GET", "/api/pro/export/sets.csv"],
      ["GET", "/api/pro/export/duur.csv"],
      ["GET", "/api/pro/deellinks"],
      ["POST", "/api/pro/deellinks", { naam: "Trainer", onderdelen: ["kracht"], dagen: 7 }],
      ["POST", "/api/pro/wens", { tekst: "Drie keer per week, vooral billen" }],
    ];
    for (const [methode, pad, body] of dicht) {
      const res = await vraagAls(cookieEva, methode, pad, body);
      assert.equal(res.statusCode, 402, `${methode} ${pad}`);
      assert.equal(res.json().errorCode, "PRO_VEREIST");
    }
    // De gratis basis: standaardschema, training, opwarmsets — geen bijsturing.
    assert.equal((await vraagAls(cookieEva, "POST", "/api/standaardschema", { dagenPerWeek: 3 })).statusCode, 200);
    const scherm = (await vraagAls(cookieEva, "GET", "/api/vandaag")).json();
    assert.equal((await vraagAls(cookieEva, "POST", "/api/trainingen", { schemaId: scherm.volgendeSchema.id, licht: true })).statusCode, 402);
    const { schemas } = (await vraagAls(cookieEva, "GET", "/api/schemas")).json();
    const regels = schemas[0].oefeningen.map((r: any) => ({ ...r, supersetGroep: r.supersetGroep || null }));
    // Zonder Pro geen eigen progressieregel of techniek; een gewone wijziging mag wel.
    assert.equal((await vraagAls(cookieEva, "PUT", `/api/schemas/${schemas[0].id}`, { oefeningen: [{ ...regels[0], techniek: "dropset" }, ...regels.slice(1)] })).statusCode, 402);
    assert.equal((await vraagAls(cookieEva, "PUT", `/api/schemas/${schemas[0].id}`, { oefeningen: [{ ...regels[0], progressie: "rir" }, ...regels.slice(1)] })).statusCode, 402);
    assert.equal((await vraagAls(cookieEva, "PUT", `/api/schemas/${schemas[0].id}`, { oefeningen: regels })).statusCode, 200);
    const start = (await vraagAls(cookieEva, "POST", "/api/trainingen", { schemaId: scherm.volgendeSchema.id })).json();
    const detail = (await vraagAls(cookieEva, "GET", `/api/trainingen/${start.id}`)).json();
    assert.equal(detail.pro, false);
    const eerste = detail.oefeningen[0];
    const set = await vraagAls(cookieEva, "PUT", `/api/trainingen/${start.id}/oefeningen/${eerste.id}/sets/1`, { gewicht: 40, reps: 8, rir: 4, pijn: null });
    assert.equal(set.statusCode, 200);
    assert.equal(set.json().bijsturing, null, "bijsturen per set is Pro");
    assert.equal((await vraagAls(cookieEva, "PUT", `/api/trainingen/${start.id}/oefeningen/${eerste.id}/sets/5`, { gewicht: 30, reps: 8, rir: 0, pijn: null, soort: "drop" })).statusCode, 400);
    await vraagAls(cookieEva, "POST", `/api/trainingen/${start.id}/afronden`);
    const volgende = (await vraagAls(cookieEva, "GET", `/api/trainingen/${start.id}`)).json().oefeningen[0];
    assert.ok(Array.isArray(volgende.opwarmen), "opwarmsets zijn gratis");
    assert.equal((await vraagAls("", "POST", "/api/gedeeld", { token: "x".repeat(32) })).statusCode, 404);
  });

  test("Pro: analyse, advies voor vandaag, lichte dag, blokken, technieken en bijsturen per set", async () => {
    const bezig = await prisma.training.findFirst({ where: { gebruikerId: ikId, status: "bezig" } });
    if (bezig) await vraag("POST", `/api/trainingen/${bezig.id}/afronden`);
    const analyse = (await vraag("GET", "/api/pro/analyse")).json();
    assert.ok(analyse.oefeningen.length > 0);
    const o = analyse.oefeningen[0];
    assert.equal(o.richtgewichten.length, 6);
    assert.ok(o.records.length > 0);
    assert.equal(analyse.volume.blokken.length, 8);
    assert.ok(analyse.volume.rijen.every((r: any) => r.weken.length === 8 && r.label));

    const advies = (await vraag("GET", "/api/pro/vandaag")).json();
    assert.ok(["normaal", "lichte_dag", "deload"].includes(advies.advies));
    assert.ok(advies.redenen.length > 0);
    assert.equal(typeof advies.hybride.week.minuten, "number");

    // Lichte dag: één set minder dan het schema, een rep meer over.
    const scherm = (await vraag("GET", "/api/vandaag")).json();
    const { schemas } = (await vraag("GET", "/api/schemas")).json();
    const schema = schemas.find((s: any) => s.id === scherm.volgendeSchema.id);
    const licht = (await vraag("POST", "/api/trainingen", { schemaId: schema.id, licht: true })).json();
    const lichtDetail = (await vraag("GET", `/api/trainingen/${licht.id}`)).json();
    if (scherm.programma.fase.fase === "normaal") {
      assert.equal(lichtDetail.training.fase, "licht");
      assert.equal(lichtDetail.oefeningen[0].aantalSets, Math.max(1, schema.oefeningen[0].aantalSets - 1));
    }
    assert.equal((await vraag("DELETE", `/api/trainingen/${licht.id}`)).statusCode, 200);

    // Blokken: een krachtplan vanaf vandaag; de training legt het blok vast (opbouw: RIR +1).
    const dag = scherm.gewicht.vandaag;
    assert.equal((await vraag("PUT", "/api/pro/periodisering", { doel: "kracht", start: "2020-01-01" })).statusCode, 400);
    const plan = (await vraag("PUT", "/api/pro/periodisering", { doel: "kracht", start: dag })).json();
    assert.equal(plan.plan.totaalWeken, 9);
    assert.equal(plan.blok.soort, "opbouw");
    const inBlok = (await vraag("POST", "/api/trainingen", { schemaId: schema.id })).json();
    const blokDetail = (await vraag("GET", `/api/trainingen/${inBlok.id}`)).json();
    assert.equal(blokDetail.training.blok, "opbouw");
    if (blokDetail.training.fase === "normaal" && schema.oefeningen[0].doelRir !== null) {
      assert.equal(blokDetail.oefeningen[0].doelRir, Math.min(4, schema.oefeningen[0].doelRir + 1));
    }
    assert.equal((await vraag("DELETE", `/api/trainingen/${inBlok.id}`)).statusCode, 200);
    assert.equal((await vraag("DELETE", "/api/pro/periodisering")).json().plan, null);

    // Technieken en een eigen progressieregel in het schema; de training neemt ze over.
    const regels = schema.oefeningen.map((r: any) => ({ ...r, supersetGroep: r.supersetGroep || null }));
    const metTechniek = [{ ...regels[0], techniek: "dropset", progressie: "lineair" }, ...regels.slice(1)];
    assert.equal((await vraag("PUT", `/api/schemas/${schema.id}`, { oefeningen: metTechniek })).statusCode, 200);
    const t = (await vraag("POST", "/api/trainingen", { schemaId: schema.id })).json();
    const td = (await vraag("GET", `/api/trainingen/${t.id}`)).json();
    const eerste = td.oefeningen[0];
    assert.equal(eerste.techniek, "dropset");
    assert.equal(eerste.progressie, "lineair");
    assert.equal(td.pro, true);
    const pad = (n: number) => `/api/trainingen/${t.id}/oefeningen/${eerste.id}/sets/${n}`;
    // Onder de range met 0 over: zwaarder dan bedoeld, de volgende set gaat omlaag.
    const s1 = await vraag("PUT", pad(1), { gewicht: 60, reps: Math.max(0, eerste.repsMin - 1), rir: 0, pijn: null });
    if (eerste.aantalSets > 1 && eerste.gewichtsstap > 0) {
      assert.equal(s1.json().bijsturing.actie, "omlaag", JSON.stringify(s1.json().bijsturing));
      assert.ok(s1.json().bijsturing.gewicht < 60);
    }
    const dropNummer = eerste.aantalSets + 1;
    assert.equal((await vraag("PUT", pad(dropNummer), { gewicht: 45, reps: 8, rir: 0, pijn: null, soort: "drop" })).statusCode, 200);
    assert.equal((await vraag("PUT", pad(dropNummer + 1), { gewicht: 45, reps: 8, rir: 0, pijn: null, soort: "myo" })).statusCode, 400);
    const naDrop = (await vraag("GET", `/api/trainingen/${t.id}`)).json().oefeningen[0];
    assert.equal(naDrop.sets.find((s: any) => s.nummer === dropNummer).soort, "drop");
    assert.equal((await vraag("DELETE", `/api/trainingen/${t.id}`)).statusCode, 200);
    assert.equal((await vraag("PUT", `/api/schemas/${schema.id}`, { oefeningen: regels })).statusCode, 200);
  });

  test("Pro: duurtraining, pijnlogboek, export en leeslinks — elk account alleen het eigen", async () => {
    const cookieEva = await sessieVoor("eva@test.nl");
    const evaId = (await prisma.gebruiker.findUniqueOrThrow({ where: { email: "eva@test.nl" } })).id;
    await prisma.gebruiker.update({ where: { id: evaId }, data: { pro: true } });
    const dag = (await vraag("GET", "/api/vandaag")).json().gewicht.vandaag;

    // Duurtraining
    assert.equal((await vraag("POST", "/api/pro/duur", { datum: dag, soort: "hardlopen", minuten: 0, intensiteit: "rustig" })).statusCode, 400);
    const duur = (await vraag("POST", "/api/pro/duur", { datum: dag, soort: "hardlopen", minuten: 40, afstandKm: 8.25, intensiteit: "interval", notitie: "6×800" })).json();
    const lijst = (await vraag("GET", "/api/pro/duur")).json();
    assert.equal(lijst.duurtrainingen[0].afstandMeter, 8250);
    assert.equal(lijst.week.minuten, 40);
    assert.equal((await vraagAls(cookieEva, "GET", "/api/pro/duur")).json().duurtrainingen.length, 0, "Eva ziet A's duurtraining niet");
    assert.equal((await vraagAls(cookieEva, "DELETE", `/api/pro/duur/${duur.id}`)).statusCode, 404);
    assert.match((await vraag("GET", "/api/pro/export/duur.csv")).body, /^﻿Datum;Soort;Minuten;Afstand \(km\)/);
    assert.match((await vraag("GET", "/api/pro/export/duur.csv")).body, /Hardlopen;40;8,25;interval;6×800/);

    // Pijnlogboek
    const notitie = (await vraag("POST", "/api/pro/pijn/notities", { datum: dag, plek: "knie", ernst: 3, notitie: "Zeurt na traplopen" })).json();
    assert.equal((await vraagAls(cookieEva, "PATCH", `/api/pro/pijn/notities/${notitie.id}`, { status: "hersteld" })).statusCode, 404);
    assert.equal((await vraag("PATCH", `/api/pro/pijn/notities/${notitie.id}`, { status: "hersteld" })).statusCode, 200);
    const pijn = (await vraag("GET", "/api/pro/pijn")).json();
    assert.equal(pijn.notities[0].status, "hersteld");
    assert.equal(pijn.notities[0].herstelOp, dag);
    assert.ok(pijn.plekken.some((p: any) => p.plek === "knie"), "pijn per set uit eerdere tests telt mee");
    assert.equal((await vraagAls(cookieEva, "GET", "/api/pro/pijn")).json().notities.length, 0);

    // Export van alle sets
    const sets = await vraag("GET", "/api/pro/export/sets.csv");
    assert.equal(sets.statusCode, 200);
    assert.match(String(sets.headers["content-type"]), /text\/csv/);
    assert.match(sets.body, /^﻿Datum;Training;Fase;Blok;Oefening;Set;Techniek;Gewicht \(kg\);Reps;RIR/);
    assert.ok(sets.body.split("\r\n").length > 3, sets.body);

    // Leeslink: alleen de gekozen onderdelen, intrekken werkt meteen, verlopen ook.
    assert.equal((await vraag("POST", "/api/pro/deellinks", { naam: "Fysio", onderdelen: [], dagen: 30 })).statusCode, 400);
    const nieuw = (await vraag("POST", "/api/pro/deellinks", { naam: "Fysio Sanne", onderdelen: ["pijn", "kracht"], dagen: 30 })).json();
    const token = nieuw.url.split("#")[1];
    assert.ok(token.length >= 30);
    assert.equal(await prisma.deellink.count({ where: { tokenHash: token } }), 0, "alleen de hash staat in de database");
    const gezien = await vraagAls("", "POST", "/api/gedeeld", { token });
    assert.equal(gezien.statusCode, 200);
    const inhoud = gezien.json();
    assert.equal(inhoud.van, "Ik");
    assert.equal(inhoud.voor, "Fysio Sanne");
    assert.equal(inhoud.trainingen, null, "niet gekozen, niet gedeeld");
    assert.equal(inhoud.duur, null);
    assert.ok(inhoud.pijn.notities.length > 0);
    assert.ok(!JSON.stringify(inhoud).includes("ik@test.nl"));
    assert.ok(!JSON.stringify(inhoud).includes("lichaamsgewicht"));
    assert.equal((await vraagAls(cookieEva, "POST", `/api/pro/deellinks/${nieuw.link.id}/intrekken`)).statusCode, 404, "Eva trekt A's link niet in");
    assert.equal((await vraagAls(cookieEva, "GET", "/api/pro/deellinks")).json().links.length, 0);
    assert.ok((await vraag("GET", "/api/pro/deellinks")).json().links[0].laatstBekekenOp);
    assert.equal((await vraag("POST", `/api/pro/deellinks/${nieuw.link.id}/intrekken`)).statusCode, 200);
    assert.equal((await vraagAls("", "POST", "/api/gedeeld", { token })).statusCode, 404);

    const evaLink = (await vraagAls(cookieEva, "POST", "/api/pro/deellinks", { naam: "Trainer", onderdelen: ["trainingen"], dagen: 7 })).json();
    const evaToken = evaLink.url.split("#")[1];
    const evaGedeeld = (await vraagAls("", "POST", "/api/gedeeld", { token: evaToken })).json();
    assert.equal(evaGedeeld.van, "Eva", "alleen de voornaam");
    assert.equal(evaGedeeld.trainingen.length, 1);
    await prisma.gebruiker.update({ where: { id: evaId }, data: { pro: false } });
    assert.equal((await vraagAls("", "POST", "/api/gedeeld", { token: evaToken })).statusCode, 404, "zonder Pro werkt de link niet meer");
    await prisma.gebruiker.update({ where: { id: evaId }, data: { pro: true } });
    await prisma.deellink.updateMany({ where: { gebruikerId: evaId }, data: { verlooptOp: new Date(Date.now() - 1000) } });
    assert.equal((await vraagAls("", "POST", "/api/gedeeld", { token: evaToken })).statusCode, 404, "verlopen");

    // In je gegevensdownload, zonder tokenhash; weg bij het verwijderen van je account.
    const exp = (await vraagAls(cookieEva, "GET", "/api/account/export")).json();
    assert.equal(exp.deellinks.length, 1);
    assert.ok(!JSON.stringify(exp).includes("tokenHash"));
    await vraagAls(cookieEva, "POST", "/api/pro/duur", { datum: dag, soort: "fietsen", minuten: 30, intensiteit: "rustig" });
    assert.equal((await vraagAls(cookieEva, "DELETE", "/api/account", { wachtwoord: "eva-wachtwoord-1" })).statusCode, 200);
    for (const tabel of ["duurtraining", "pijnnotitie", "deellink"] as const) {
      assert.equal(await (prisma[tabel] as any).count({ where: { gebruikerId: evaId } }), 0, tabel);
    }
    assert.equal((await vraag("GET", "/api/pro/duur")).json().duurtrainingen.length, 1, "A houdt de eigen duurtraining");
  });

  test("account: gegevens downloaden en verwijderen met alles erop en eraan", async () => {
    // B traint eerst, zodat er trainingen, sets en oefeningen zijn om te verwijderen.
    const scherm = (await vraagAls(cookieB, "GET", "/api/vandaag")).json();
    const start = (await vraagAls(cookieB, "POST", "/api/trainingen", { schemaId: scherm.volgendeSchema.id })).json();
    const detail = (await vraagAls(cookieB, "GET", `/api/trainingen/${start.id}`)).json();
    assert.equal((await vraagAls(cookieB, "PUT", `/api/trainingen/${start.id}/oefeningen/${detail.oefeningen[0].id}/sets/1`, { gewicht: 40, reps: 8, rir: 2, pijn: null })).statusCode, 200);

    const exp = await vraagAls(cookieB, "GET", "/api/account/export");
    assert.equal(exp.statusCode, 200);
    assert.match(String(exp.headers["content-disposition"]), /attachment; filename="rslnt-gegevens-/);
    const gegevens = exp.json();
    assert.equal(gegevens.account.email, "bo@test.nl");
    assert.equal(gegevens.trainingen.length, 1);
    assert.equal(gegevens.trainingen[0].oefeningen[0].sets[0].gewicht, 40);
    assert.deepEqual(gegevens.lichaamsgewicht.map((g: any) => g.gewicht), [70]);
    assert.ok(!JSON.stringify(gegevens).includes("wachtwoordHash"));
    assert.ok(!JSON.stringify(gegevens).includes("ik@test.nl"));

    assert.equal((await vraag("DELETE", "/api/account", { wachtwoord: "goed-wachtwoord" })).json().errorCode, "ADMIN_NIET_VERWIJDERBAAR");
    assert.equal((await vraagAls(cookieB, "DELETE", "/api/account", { wachtwoord: "fout-wachtwoord" })).statusCode, 400);
    const bId = (await prisma.gebruiker.findUniqueOrThrow({ where: { email: "bo@test.nl" } })).id;
    assert.equal((await vraagAls(cookieB, "DELETE", "/api/account", { wachtwoord: "bo-derde-wachtwoord" })).statusCode, 200);
    for (const tabel of ["training", "programma", "oefening", "lichaamsgewicht", "herstelcheck", "profiel", "voorkeuren"] as const) {
      assert.equal(await (prisma[tabel] as any).count({ where: { gebruikerId: bId } }), 0, tabel);
    }
    assert.equal(await prisma.gebruiker.count({ where: { id: bId } }), 0);
    assert.equal((await vraagAls(cookieB, "GET", "/api/vandaag")).statusCode, 401);
    // A merkt er niets van.
    assert.match((await vraag("GET", "/api/vandaag")).json().programma.naam, /Op maat|Benen/);
    assert.ok((await prisma.training.count({ where: { gebruikerId: ikId } })) > 0);
  });
});

