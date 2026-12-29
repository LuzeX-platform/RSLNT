import type { FastifyReply, FastifyRequest } from "fastify";
import { maakSessieToken, SESSIE_TTL_SECONDEN, VERLENG_NA_SECONDEN, verifieerSessieToken } from "../auth.js";
import { prisma } from "../db.js";

export interface IngelogdeGebruiker {
  gebruikerId: string;
  email: string;
  rol: "lid" | "admin";
}

declare module "fastify" {
  interface FastifyRequest {
    gebruiker?: IngelogdeGebruiker;
  }
}

export const COOKIE_NAME = process.env.SESSION_COOKIE_NAME ?? "luzex_rslnt_sessie";

export function zetSessieCookie(reply: FastifyReply, token: string) {
  reply.setCookie(COOKIE_NAME, token, {
    httpOnly: true,
    // "lax" zoals CMMNTY: een iPhone-app op het beginscherm opent soms via een link van buiten
    // (bijv. een herinnering), en met "strict" ben je dan schijnbaar uitgelogd. Schrijvende
    // requests blijven beschermd door de Origin-check in app.ts.
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSIE_TTL_SECONDEN,
  });
}

export function wisSessieCookie(reply: FastifyReply) {
  reply.clearCookie(COOKIE_NAME, { path: "/" });
}

export function leesSessie(request: FastifyRequest): ReturnType<typeof verifieerSessieToken> | null {
  const token = request.cookies[COOKIE_NAME];
  if (!token) return null;
  try {
    return verifieerSessieToken(token);
  } catch {
    return null;
  }
}

/**
 * De sessie plus een controle in de database: bestaat het account nog, is het bevestigd en is de
 * sessie niet vervallen door een nieuw wachtwoord? Zo is een verwijderd account meteen uitgelogd.
 */
export async function geldigeSessie(request: FastifyRequest, reply?: FastifyReply): Promise<IngelogdeGebruiker | null> {
  const sessie = leesSessie(request);
  if (!sessie) return null;
  const g = await prisma.gebruiker.findUnique({
    where: { id: sessie.gebruikerId },
    select: { id: true, email: true, rol: true, sessieVersie: true, emailBevestigdOp: true },
  });
  if (!g || g.sessieVersie !== sessie.versie || !g.emailBevestigdOp) return null;
  if (reply) verlengSessie(request, reply, sessie);
  return { gebruikerId: g.id, email: g.email, rol: g.rol === "admin" ? "admin" : "lid" };
}

/** Header waarmee de pagina een verzoek markeert dat niet van jou komt maar van een timer
 *  (bijv. de stand van "Samen trainen" elke paar seconden ophalen). */
export const ACHTERGROND_HEADER = "x-rslnt-achtergrond";

/**
 * Activiteit verlengt de sessie met weer 15 minuten (zie auth.ts). Een verzoek van een timer
 * telt niet: anders houdt een open pagina met "Samen trainen" je eeuwig ingelogd, ook als de
 * telefoon onbeheerd op de bank ligt. Hooguit één nieuw token per minuut.
 */
function verlengSessie(request: FastifyRequest, reply: FastifyReply, sessie: NonNullable<ReturnType<typeof leesSessie>>) {
  if (request.headers[ACHTERGROND_HEADER]) return;
  if (Date.now() / 1000 - sessie.uitgegevenOp < VERLENG_NA_SECONDEN) return;
  zetSessieCookie(reply, maakSessieToken({ gebruikerId: sessie.gebruikerId, email: sessie.email, versie: sessie.versie }));
}

/** preHandler voor alles achter de login. */
export async function requireIngelogd(request: FastifyRequest, reply: FastifyReply) {
  const gebruiker = await geldigeSessie(request, reply);
  if (!gebruiker) {
    if (request.cookies[COOKIE_NAME]) wisSessieCookie(reply);
    return reply.code(401).send({ errorCode: "NIET_INGELOGD" });
  }
  request.gebruiker = gebruiker;
}

/** preHandler voor admin-only routes. Altijd ná requireIngelogd, nooit los. */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  if (request.gebruiker?.rol !== "admin") {
    return reply.code(403).send({ errorCode: "GEEN_TOEGANG" });
  }
}

/** Het account van dit verzoek. Alleen te gebruiken achter requireIngelogd. */
export function gid(request: FastifyRequest): string {
  const id = request.gebruiker?.gebruikerId;
  if (!id) throw new Error("gid() zonder requireIngelogd");
  return id;
}
