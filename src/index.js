// Vandagen – toegangsworker
// - /api/agenda, /api/weekagenda, /api/tasks…  → doorgestuurd naar de Google-worker
// - /api/reflexels                             → Reflexels bewaren in Cloudflare KV
// - al het andere                              → bestanden uit de map public/

const API_ROUTES = {
  "/api/agenda": "/",
  "/api/weekagenda": "/weekagenda",
  "/api/tasks": "/tasks",
  "/api/tasks/complete": "/tasks/complete"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const doel = API_ROUTES[url.pathname];

    if (doel !== undefined) {
      const zoekterm = url.pathname === "/api/weekagenda" ? url.search : "";
      return env.AGENDA_SERVICE.fetch(
        new Request("https://internal" + doel + zoekterm, request)
      );
    }

    if (url.pathname === "/api/reflexels") {
      return reflexels(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return new Response("Niet gevonden", { status: 404 });
    }

    return env.ASSETS.fetch(request);
  }
};


/* =========================================================
   Reflexels in KV
   Eén sleutel per gebruiker: "reflexels:<e-mailadres uit Access>".
   Bij elke PUT voegt de server samen met wat er al staat, zodat
   telefoon en computer elkaar niet overschrijven.
   ========================================================= */

const MAX_REFLEXELS = 5000;
const MAX_TEKST = 100000;
const MAX_VERZOEK = 5 * 1024 * 1024;

function json(gegevens, status = 200) {
  return Response.json(gegevens, { status, headers: { "Cache-Control": "no-store" } });
}

async function reflexels(request, env) {
  if (!env.REFLEXELS) return json({ error: "Opslag is niet ingesteld" }, 500);

  const gebruiker = await controleerAccess(request, env);
  if (!gebruiker) return json({ error: "Geen toegang" }, 403);

  const sleutel = "reflexels:" + gebruiker;
  const opgeslagen = (await env.REFLEXELS.get(sleutel, "json")) || { reflexels: [], actief: null };

  if (request.method === "GET") return json(opgeslagen);

  if (request.method !== "PUT") return json({ error: "Niet toegestaan" }, 405);

  const lengte = Number(request.headers.get("Content-Length") || 0);
  if (lengte > MAX_VERZOEK) return json({ error: "Te groot" }, 413);

  let binnen;
  try {
    binnen = JSON.parse(await request.text());
  } catch {
    return json({ error: "Ongeldig verzoek" }, 400);
  }

  const nieuweLijst = Array.isArray(binnen?.reflexels) ? binnen.reflexels.filter(isReflexel) : [];
  const samen = {
    reflexels: voegSamen(opgeslagen.reflexels || [], nieuweLijst),
    actief: nieuwste(opgeslagen.actief, isConcept(binnen?.actief) ? schoonConcept(binnen.actief) : null)
  };

  if (samen.reflexels.length > MAX_REFLEXELS) return json({ error: "Te veel Reflexels" }, 413);

  await env.REFLEXELS.put(sleutel, JSON.stringify(samen));
  return json(samen);
}

function isReflexel(item) {
  return item && typeof item === "object" &&
    (typeof item.id === "number" || (typeof item.id === "string" && item.id.length < 100)) &&
    typeof item.datum === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.datum) &&
    typeof item.tekst === "string" && item.tekst.length <= MAX_TEKST;
}

function schoon(item) {
  return {
    id: item.id,
    datum: item.datum,
    tekst: item.tekst,
    bijgewerkt: Number(item.bijgewerkt) || 0
  };
}

// Per id blijft de versie die het laatst is bijgewerkt
function voegSamen(oud, nieuw) {
  const lijst = new Map();
  for (const item of oud) lijst.set(String(item.id), schoon(item));
  for (const item of nieuw) {
    const huidig = lijst.get(String(item.id));
    if (!huidig || (Number(item.bijgewerkt) || 0) > huidig.bijgewerkt) {
      lijst.set(String(item.id), schoon(item));
    }
  }
  return [...lijst.values()].sort((a, b) =>
    a.datum.localeCompare(b.datum) || String(a.id).localeCompare(String(b.id))
  );
}

// Het concept in het tekstvak (mag leeg zijn: dan is het afgerond)
function isConcept(item) {
  return item && typeof item === "object" &&
    typeof item.tekst === "string" && item.tekst.length <= MAX_TEKST;
}

function schoonConcept(item) {
  return {
    id: typeof item.id === "number" || typeof item.id === "string" ? item.id : null,
    datum: typeof item.datum === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.datum) ? item.datum : null,
    tekst: item.tekst,
    bijgewerkt: Number(item.bijgewerkt) || 0
  };
}

function nieuwste(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return (b.bijgewerkt || 0) > (a.bijgewerkt || 0) ? b : a;
}


/* =========================================================
   Cloudflare Access controleren
   Access zet een ondertekend token in de header
   Cf-Access-Jwt-Assertion. We controleren de handtekening met de
   openbare sleutels van je Access-team, zodat niemand zich via een
   ander adres als jou kan voordoen.
   ========================================================= */

let sleutelCache = { team: null, sleutels: null, tot: 0 };

async function accessSleutels(team) {
  if (sleutelCache.team === team && sleutelCache.sleutels && Date.now() < sleutelCache.tot) {
    return sleutelCache.sleutels;
  }
  const response = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error("Access-sleutels ophalen mislukt");
  const { keys } = await response.json();
  sleutelCache = { team, sleutels: keys || [], tot: Date.now() + 60 * 60 * 1000 };
  return sleutelCache.sleutels;
}

function base64url(tekst) {
  const b64 = tekst.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(tekst.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

async function controleerAccess(request, env) {
  const team = env.ACCESS_TEAM;
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!team || !token) return null;

  try {
    const [kop, inhoud, handtekening] = token.split(".");
    const header = JSON.parse(new TextDecoder().decode(base64url(kop)));
    const claims = JSON.parse(new TextDecoder().decode(base64url(inhoud)));

    if (header.alg !== "RS256") return null;

    const sleutel = (await accessSleutels(team)).find(k => k.kid === header.kid);
    if (!sleutel) return null;

    const publiek = await crypto.subtle.importKey(
      "jwk", sleutel, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    const geldig = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5", publiek, base64url(handtekening),
      new TextEncoder().encode(kop + "." + inhoud)
    );
    if (!geldig) return null;

    const nu = Math.floor(Date.now() / 1000);
    if (claims.iss !== `https://${team}`) return null;
    if (!claims.exp || claims.exp < nu) return null;
    if (env.ACCESS_AUD) {
      const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!aud.includes(env.ACCESS_AUD)) return null;
    }
    if (typeof claims.email !== "string" || !claims.email) return null;

    return claims.email.toLowerCase();
  } catch {
    return null;
  }
}
