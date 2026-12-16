// Vandagen – Google-worker
// Haalt afspraken (via het geheime iCal-adres) en taken (via Google Tasks) op.
// Deze worker is alleen bereikbaar via de service binding vanuit de app;
// workers.dev en preview-adressen staan uit in wrangler.jsonc.
//
// Instellingen (als Secret in Cloudflare):
//   GOOGLE_CALENDER_ICAL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
// Optioneel (gewone variabele):
//   ALLEEN_LEZEN = "ja"  → afvinken wordt nagebootst, Google wordt niet aangepast

const ZONE = "Europe/Amsterdam";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;

    try {
      switch (route) {
        case "GET /":
          return json(await afsprakenVoorDag(env, vandaag()));
        case "GET /weekagenda":
          return await weekagenda(url, env);
        case "GET /tasks":
          return json(await openTaken(env));
        case "POST /tasks/complete":
          return await voltooiTaak(request, env);
        default:
          return json({ error: "Niet gevonden" }, 404);
      }
    } catch (fout) {
      if (!fout.publiek || fout.status >= 500) console.error(route, fout);
      return json({ error: fout.publiek ? fout.message : "Er ging iets mis" }, fout.status || 500);
    }
  }
};

/* ---------- Hulpjes ---------- */

function json(gegevens, status = 200) {
  return Response.json(gegevens, {
    status,
    headers: { "Cache-Control": "no-store" }
  });
}

// Fout met een melding die de app mag zien
function fout(melding, status) {
  const f = new Error(melding);
  f.publiek = true;
  f.status = status;
  return f;
}


/* =========================================================
   Agenda
   ========================================================= */

async function haalIcal(env) {
  if (!env.GOOGLE_CALENDER_ICAL) throw fout("Agenda-instelling ontbreekt", 500);

  const response = await fetch(env.GOOGLE_CALENDER_ICAL);
  if (!response.ok) throw fout("Google Agenda kon niet worden opgehaald", 502);

  return response.text();
}

async function afsprakenVoorDag(env, dag) {
  return afsprakenOpDag(leesAfspraken(await haalIcal(env)), dag);
}

async function weekagenda(url, env) {
  const datum = url.searchParams.get("datum");
  let maandag;

  if (datum) {
    const delen = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datum);
    if (!delen) throw fout("Ongeldige datum", 400);
    maandag = { jaar: +delen[1], maand: +delen[2], dag: +delen[3] };
    if (dagSleutel(vanDagNummer(dagNummer(maandag))) !== datum) throw fout("Ongeldige datum", 400);
  } else {
    maandag = vandaag();
  }

  // Altijd vanaf maandag
  const start = dagNummer(maandag) - ((weekdag(maandag) + 6) % 7);
  const afspraken = leesAfspraken(await haalIcal(env));
  const week = [];

  for (let i = 0; i < 7; i++) {
    const dag = vanDagNummer(start + i);
    for (const afspraak of afsprakenOpDag(afspraken, dag)) {
      week.push({ datum: dagSleutel(dag), ...afspraak });
    }
  }

  return json(week);
}


/* ---------- Datums ---------- */

function onderdelen(date, zone = ZONE) {
  const delen = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);

  return Object.fromEntries(
    delen.filter(x => x.type !== "literal").map(x => [x.type, Number(x.value)])
  );
}

function vandaag() {
  const p = onderdelen(new Date());
  return { jaar: p.year, maand: p.month, dag: p.day };
}

function dagNummer(d) {
  return Math.floor(Date.UTC(d.jaar, d.maand - 1, d.dag) / 86400000);
}

function vanDagNummer(n) {
  const d = new Date(n * 86400000);
  return { jaar: d.getUTCFullYear(), maand: d.getUTCMonth() + 1, dag: d.getUTCDate() };
}

function weekdag(d) {
  return new Date(Date.UTC(d.jaar, d.maand - 1, d.dag)).getUTCDay();
}

function dagSleutel(d) {
  return [d.jaar, String(d.maand).padStart(2, "0"), String(d.dag).padStart(2, "0")].join("-");
}

function zelfdeDag(a, b) {
  return a.jaar === b.jaar && a.maand === b.maand && a.dag === b.dag;
}

function dagenInMaand(jaar, maand) {
  return new Date(Date.UTC(jaar, maand, 0)).getUTCDate();
}

// iCal-datum lezen: "20261214T093000", "20261214T083000Z" of (hele dag) "20261214"
function datumWaarde(item) {
  if (!item) return null;

  const v = item.waarde.trim();
  const zone = item.regel.match(/TZID=([^;:]+)/)?.[1] || ZONE;

  if (/^\d{8}$/.test(v)) {
    return {
      jaar: +v.slice(0, 4), maand: +v.slice(4, 6), dag: +v.slice(6, 8),
      heleDag: true
    };
  }

  if (!/^\d{8}T\d{6}Z?$/.test(v)) return null;

  return {
    jaar: +v.slice(0, 4), maand: +v.slice(4, 6), dag: +v.slice(6, 8),
    uur: +v.slice(9, 11), minuut: +v.slice(11, 13), seconde: +v.slice(13, 15),
    utc: v.endsWith("Z"),
    zone
  };
}

// Lokale tijd in een tijdzone omzetten naar een echt moment
function naarMoment(d) {
  const basis = Date.UTC(d.jaar, d.maand - 1, d.dag, d.uur || 0, d.minuut || 0, d.seconde || 0);
  if (d.utc) return new Date(basis);

  let tijd = basis;
  for (let i = 0; i < 4; i++) {
    const p = onderdelen(new Date(tijd), d.zone || ZONE);
    const lokaal = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const volgende = tijd - (lokaal - basis);
    if (volgende === tijd) break;
    tijd = volgende;
  }
  return new Date(tijd);
}

// De dag (in Amsterdam) waarop een moment valt
function lokaleDag(d) {
  if (d.heleDag) return d;
  const p = onderdelen(naarMoment(d));
  return { jaar: p.year, maand: p.month, dag: p.day };
}

function tijdTekst(moment) {
  return new Intl.DateTimeFormat("nl-NL", {
    timeZone: ZONE, hour: "2-digit", minute: "2-digit", hour12: false
  }).format(moment);
}


/* ---------- iCal lezen ---------- */

function eigenschappen(blok) {
  const regels = blok.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const resultaat = {};

  for (const regel of regels) {
    const i = regel.indexOf(":");
    if (i < 0) continue;

    const sleutel = regel.slice(0, i).split(";")[0];
    (resultaat[sleutel] ||= []).push({ regel: regel.slice(0, i), waarde: regel.slice(i + 1) });
  }
  return resultaat;
}

// Tekst uit iCal terugzetten: "\," → ",", "\n" → spatie
function icalTekst(waarde) {
  return (waarde || "")
    .replace(/\\[nN]/g, " ")
    .replace(/\\([,;\\])/g, "$1")
    .trim();
}

function leesAfspraken(ical) {
  const blokken = ical
    .split("BEGIN:VEVENT")
    .slice(1)
    .map(x => eigenschappen(x.split("END:VEVENT")[0]));

  const hoofd = [];
  const uitzonderingen = new Map();

  for (const p of blokken) {
    const uid = p.UID?.[0]?.waarde;
    const start = datumWaarde(p.DTSTART?.[0]);
    if (!uid || !start) continue;

    const afspraak = {
      uid,
      start,
      startDag: lokaleDag(start),
      einde: datumWaarde(p.DTEND?.[0]),
      titel: icalTekst(p.SUMMARY?.[0]?.waarde) || "Afspraak",
      geannuleerd: p.STATUS?.[0]?.waarde === "CANCELLED",
      herhaling: p.RRULE?.[0]?.waarde || null,
      uitgesloten: (p.EXDATE || [])
        .flatMap(x => x.waarde.split(",").map(waarde => ({ regel: x.regel, waarde })))
        .map(datumWaarde)
        .filter(Boolean)
        .map(lokaleDag)
    };

    const vervangt = datumWaarde(p["RECURRENCE-ID"]?.[0]);
    if (vervangt) {
      afspraak.vervangt = lokaleDag(vervangt);
      if (!uitzonderingen.has(uid)) uitzonderingen.set(uid, []);
      uitzonderingen.get(uid).push(afspraak);
    } else {
      hoofd.push(afspraak);
    }
  }

  return { hoofd, uitzonderingen };
}


/* ---------- Herhalingen ---------- */

const WEEKDAGEN = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function herhalingsRegels(tekst) {
  return Object.fromEntries(tekst.split(";").map(deel => deel.split("=")));
}

// Klopt de patroon-regel (zonder UNTIL/COUNT) voor deze dag?
function past(start, r, doel) {
  const verschil = dagNummer(doel) - dagNummer(start);
  if (verschil < 0) return false;

  const interval = Math.max(1, Number(r.INTERVAL || 1));

  switch (r.FREQ) {
    case "DAILY":
      return verschil % interval === 0;

    case "WEEKLY": {
      const dagen = r.BYDAY ? r.BYDAY.split(",").map(d => WEEKDAGEN[d.slice(-2)]) : [weekdag(start)];
      const startWeek = dagNummer(start) - ((weekdag(start) + 6) % 7);
      const doelWeek = dagNummer(doel) - ((weekdag(doel) + 6) % 7);
      const weken = (doelWeek - startWeek) / 7;
      return weken % interval === 0 && dagen.includes(weekdag(doel));
    }

    case "MONTHLY": {
      const maanden = (doel.jaar - start.jaar) * 12 + doel.maand - start.maand;
      if (maanden % interval !== 0) return false;

      if (r.BYMONTHDAY) {
        const laatste = dagenInMaand(doel.jaar, doel.maand);
        return r.BYMONTHDAY.split(",").map(Number)
          .some(n => (n > 0 ? n : laatste + 1 + n) === doel.dag);
      }

      if (r.BYDAY) {
        // Bijvoorbeeld "2TU" (tweede dinsdag) of "-1FR" (laatste vrijdag)
        return r.BYDAY.split(",").some(deel => {
          const m = /^([+-]?\d)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(deel);
          if (!m || WEEKDAGEN[m[2]] !== weekdag(doel)) return false;
          if (!m[1]) return true;
          const n = Number(m[1]);
          const vanVoren = Math.ceil(doel.dag / 7);
          const vanAchteren = Math.ceil((dagenInMaand(doel.jaar, doel.maand) - doel.dag + 1) / 7);
          return n > 0 ? vanVoren === n : vanAchteren === -n;
        });
      }

      return doel.dag === start.dag;
    }

    case "YEARLY": {
      const jaren = doel.jaar - start.jaar;
      return jaren % interval === 0 && doel.maand === start.maand && doel.dag === start.dag;
    }

    default:
      return false;
  }
}

function valtOpDag(start, herhaling, doel) {
  if (!herhaling) return zelfdeDag(start, doel);

  const r = herhalingsRegels(herhaling);
  if (!past(start, r, doel)) return false;

  if (r.UNTIL) {
    const einde = datumWaarde({ regel: "UNTIL", waarde: r.UNTIL });
    if (einde && dagNummer(doel) > dagNummer(lokaleDag(einde))) return false;
  }

  if (r.COUNT) {
    // Tellen hoeveel keer het al geweest is, tot en met deze dag
    let geteld = 0;
    for (let n = dagNummer(start); n <= dagNummer(doel); n++) {
      if (past(start, r, vanDagNummer(n))) geteld++;
      if (geteld > Number(r.COUNT)) return false;
    }
  }

  return true;
}


/* ---------- Afspraken voor één dag ---------- */

// Valt (een herhaling van) deze afspraak op de dag? Ook meerdaagse hele-dag-afspraken.
function opDag(afspraak, doel) {
  const { start, startDag, einde, herhaling } = afspraak;

  if (start.heleDag && einde?.heleDag) {
    const duur = Math.max(1, dagNummer(einde) - dagNummer(start));
    for (let terug = 0; terug < duur; terug++) {
      const begin = vanDagNummer(dagNummer(doel) - terug);
      if (valtOpDag(startDag, herhaling, begin)) return begin;
    }
    return null;
  }

  return valtOpDag(startDag, herhaling, doel) ? doel : null;
}

function regel(afspraak, begindag) {
  const { start, startDag } = afspraak;
  if (start.heleDag) return { tijd: "hele dag", titel: afspraak.titel };

  // Zelfde kloktijd als de eerste keer, verschoven naar deze dag
  const verschuiving = dagNummer(begindag) - dagNummer(startDag);
  const moment = naarMoment({ ...start, ...vanDagNummer(dagNummer(start) + verschuiving) });
  return { tijd: tijdTekst(moment), titel: afspraak.titel };
}

function afsprakenOpDag({ hoofd, uitzonderingen }, doel) {
  const lijst = [];

  for (const afspraak of hoofd) {
    const extra = uitzonderingen.get(afspraak.uid) || [];
    const begindag = opDag(afspraak, doel);

    if (begindag &&
        !afspraak.geannuleerd &&
        !afspraak.uitgesloten.some(d => zelfdeDag(d, begindag)) &&
        !extra.some(x => zelfdeDag(x.vervangt, begindag))) {
      lijst.push(regel(afspraak, begindag));
    }

    // Losse wijzigingen van een herhaalde afspraak (andere tijd of dag)
    for (const x of extra) {
      if (x.geannuleerd) continue;
      const dag = opDag({ ...x, herhaling: null }, doel);
      if (dag) lijst.push(regel(x, dag));
    }
  }

  // Hele-dag-afspraken bovenaan, daarna op tijd
  return lijst.sort((a, b) =>
    (a.tijd === "hele dag" ? "0" : "1" + a.tijd).localeCompare(b.tijd === "hele dag" ? "0" : "1" + b.tijd)
  );
}


/* =========================================================
   Taken (Google Tasks)
   ========================================================= */

async function toegangGoogle(env) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: "refresh_token"
    })
  });

  if (!response.ok) throw fout("Google-autorisatie mislukt", 502);

  const { access_token } = await response.json();
  return access_token;
}

async function googleGet(url, token) {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw fout("Taken ophalen mislukt", 502);
  return response.json();
}

async function openTaken(env) {
  const token = await toegangGoogle(env);
  const lijsten = await googleGet("https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100", token);
  const taken = [];

  for (const lijst of lijsten.items || []) {
    let pagina = "";

    do {
      const url = "https://tasks.googleapis.com/tasks/v1/lists/" + encodeURIComponent(lijst.id) +
        "/tasks?showCompleted=false&showHidden=false&maxResults=100" +
        (pagina ? "&pageToken=" + encodeURIComponent(pagina) : "");

      const gegevens = await googleGet(url, token);

      for (const taak of gegevens.items || []) {
        if (taak.status === "needsAction" && !taak.parent) {
          taken.push({
            id: taak.id,
            titel: taak.title,
            lijst: lijst.title,
            lijstId: lijst.id,
            status: taak.status,
            datum: taak.due || null
          });
        }
      }

      pagina = gegevens.nextPageToken || "";
    } while (pagina);
  }

  return taken;
}

async function voltooiTaak(request, env) {
  let gegevens;
  try {
    gegevens = await request.json();
  } catch {
    throw fout("Ongeldig verzoek", 400);
  }

  const { id, lijstId } = gegevens || {};
  const geldig = waarde => typeof waarde === "string" && waarde.length > 0 && waarde.length < 200;
  if (!geldig(id) || !geldig(lijstId)) throw fout("Actiepunt-ID of lijst-ID ontbreekt", 400);

  // Testomgeving: doen alsof, zodat je echte taken blijven staan
  if (env.ALLEEN_LEZEN === "ja") return json({ success: true, nagebootst: true });

  const token = await toegangGoogle(env);
  const url = "https://tasks.googleapis.com/tasks/v1/lists/" + encodeURIComponent(lijstId) +
    "/tasks/" + encodeURIComponent(id);

  const response = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "completed" })
  });

  if (!response.ok) throw fout("Actiepunt voltooien mislukt", 502);

  return json({ success: true });
}
