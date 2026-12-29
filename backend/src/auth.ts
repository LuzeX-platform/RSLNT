import crypto from "node:crypto";
import argon2 from "argon2";
import jwt from "jsonwebtoken";

// Zelfde opzet als ACCRD en CMMNTY: Argon2id voor het wachtwoord, een ondertekend JWT in een
// httpOnly-cookie als sessie.
//
// Na 15 minuten zonder activiteit ben je uitgelogd. RSLNT bewaart gezondheidsgegevens (pijn,
// herstel, lichaam) en een telefoon in de sportschool ligt al gauw op een bank. Het token zelf is
// daarom maar 15 minuten geldig, en elk verzoek dat jij doet geeft een nieuw token (zie
// verlengSessie in plugins/requireAuth.ts). Zo is "15 minuten niets gedaan" op de server
// afgedwongen, niet alleen in de pagina: wie de pagina omzeilt, komt er ook niet in.
//
// Eerder was dit 90 dagen ("in de sportschool wil je niet inloggen"). Overwogen: een aparte
// kolom met de laatste activiteit in de database. Dat kost een schrijfactie per verzoek en
// voegt niets toe zolang het token zelf de vervaltijd draagt. Ook overwogen: alleen een timer in
// de pagina. Dan blijft een gestolen of achtergelaten cookie 90 dagen bruikbaar.
export const SESSIE_TTL_SECONDEN = 15 * 60;

/** Pas na zoveel seconden een nieuw token: niet bij elk verzoek een nieuwe cookie. */
export const VERLENG_NA_SECONDEN = 60;

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET ontbreekt");
  return secret;
}

export interface SessionPayload {
  gebruikerId: string;
  email: string;
  /** Moet gelijk zijn aan Gebruiker.sessieVersie; na een nieuw wachtwoord vervallen oudere sessies. */
  versie: number;
}

export async function hashWachtwoord(wachtwoord: string): Promise<string> {
  return argon2.hash(wachtwoord, { type: argon2.argon2id });
}

export async function verifieerWachtwoord(hash: string, wachtwoord: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, wachtwoord);
  } catch {
    return false;
  }
}

export function maakSessieToken(payload: SessionPayload): string {
  return jwt.sign(payload, jwtSecret(), { expiresIn: SESSIE_TTL_SECONDEN });
}

export function verifieerSessieToken(token: string): SessionPayload & { uitgegevenOp: number } {
  const { gebruikerId, email, versie, iat } = jwt.verify(token, jwtSecret()) as Partial<SessionPayload> & { iat?: number };
  if (!gebruikerId || !email) throw new Error("Ongeldige sessie");
  // jwt.verify kijkt naar exp, en tokens van vóór deze regel hebben een exp van 90 dagen. Daarom
  // ook zelf op de uitgiftetijd: zo vervallen die oude tokens meteen in plaats van nog maanden.
  const uitgegevenOp = iat ?? 0;
  if (Date.now() / 1000 - uitgegevenOp > SESSIE_TTL_SECONDEN) throw new Error("Sessie verlopen");
  // Sessies van vóór de sessieversie hebben er geen: die horen bij versie 0.
  return { gebruikerId, email, versie: versie ?? 0, uitgegevenOp };
}

// Eenmalige tokens voor de bevestigings- en resetmail, zoals CMMNTY: alleen de sha256-hash staat
// in de database, het ruwe token alleen in de mail.
export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function maakEenmaligToken(): { ruweToken: string; tokenHash: string } {
  const ruweToken = crypto.randomBytes(32).toString("hex");
  return { ruweToken, tokenHash: hashToken(ruweToken) };
}
