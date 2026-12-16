/* =========================================================
   Vandagen – werking van de app
   Alles wat je afvinkt of schrijft, wordt bewaard in de
   browser (localStorage). Agenda en taken komen via de worker
   uit Google.
   ========================================================= */

"use strict";

/* ---------- Hulpjes ---------- */

// Datum als "2026-12-14", in je eigen tijdzone
function datumSleutel(datum = new Date()) {
  return [
    datum.getFullYear(),
    String(datum.getMonth() + 1).padStart(2, "0"),
    String(datum.getDate()).padStart(2, "0")
  ].join("-");
}

function dagenErbij(datum, aantal) {
  const nieuw = new Date(datum);
  nieuw.setDate(nieuw.getDate() + aantal);
  return nieuw;
}

// Bewaarde gegevens lezen zonder dat een kapotte waarde alles stillegt
function lees(sleutel, standaard) {
  try {
    const waarde = localStorage.getItem(sleutel);
    return waarde === null ? standaard : JSON.parse(waarde);
  } catch (fout) {
    return standaard;
  }
}

function bewaar(sleutel, waarde) {
  localStorage.setItem(sleutel, JSON.stringify(waarde));
}

function maak(tag, klasse, tekst) {
  const element = document.createElement(tag);
  if (klasse) element.className = klasse;
  if (tekst !== undefined) element.textContent = tekst;
  return element;
}

// Een afbeelding die als knop werkt: ook met Enter of spatie te bedienen
function alsKnop(element, actie) {
  element.addEventListener("click", actie);
  element.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      actie();
    }
  });
}

const $ = id => document.getElementById(id);

const VANDAAG = datumSleutel();
const GISTEREN = datumSleutel(dagenErbij(new Date(), -1));

// Staat de app open over middernacht heen? Dan bij terugkomen verversen.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && datumSleutel() !== VANDAAG) {
    location.reload();
  }
});


/* ---------- Datum in de banner ---------- */

(function toonDatum() {
  const nu = new Date();
  const datum = $("datum");

  datum.textContent = nu.toLocaleDateString("nl-NL", {
    weekday: "short",
    day: "numeric",
    month: "long"
  });
  datum.appendChild(document.createElement("br"));
  datum.appendChild(maak("span", "datum-jaar", String(nu.getFullYear())));
})();


/* ---------- Dagelijkse Basis ---------- */

const iconen = document.querySelectorAll(".dashboard button");

// Elke nieuwe dag begint leeg
if (localStorage.getItem("dashboardDatum") !== VANDAAG) {
  localStorage.removeItem("dashboardKlaar");
  localStorage.setItem("dashboardDatum", VANDAAG);
}

function isBlauweDag() {
  return document.body.classList.contains("blauwe-dag-actief");
}

function updateVoortgang() {
  const aantalKlaar = document.querySelectorAll(".dashboard .done").length;

  $("voortgang").textContent = isBlauweDag()
    ? "vandaag mag minder"
    : aantalKlaar + " van " + iconen.length + " gedaan";

  $("voortgang-vulling").style.width =
    (aantalKlaar / iconen.length) * 100 + "%";
}

const klaar = lees("dashboardKlaar", []);

iconen.forEach((icoon, nummer) => {
  const gedaan = klaar.includes(nummer);
  icoon.classList.toggle("done", gedaan);
  icoon.setAttribute("aria-pressed", String(gedaan));

  icoon.addEventListener("click", () => {
    const nuGedaan = icoon.classList.toggle("done");
    icoon.setAttribute("aria-pressed", String(nuGedaan));

    const nummers = [];
    iconen.forEach((item, index) => {
      if (item.classList.contains("done")) nummers.push(index);
    });
    bewaar("dashboardKlaar", nummers);

    updateVoortgang();
  });
});


/* ---------- Blauwe Dag ---------- */
// Een afspraak "Blauwe dag" in je agenda zet de rustige weergave aan.

const blauweDagSleutel = "blauwe-dag-" + VANDAAG;

const navIconen = {
  "nav-agenda": "agenda",
  "nav-doedingels": "doedingels",
  "nav-reflexel": "reflexel"
};

function toonBlauweDag() {
  const actief = localStorage.getItem(blauweDagSleutel) === "true";

  document.body.classList.toggle("blauwe-dag-actief", actief);
  $("gewone-dag-banner").hidden = actief;
  $("blauwe-dag-banner").hidden = !actief;

  iconen.forEach(icoon => {
    icoon.querySelector("img").src =
      icoon.dataset.icoon + (actief ? " blauw" : "") + ".png";
  });

  Object.entries(navIconen).forEach(([id, naam]) => {
    $(id).src = naam + (actief ? "_blauw" : "_roze") + ".png";
  });

  updateVoortgang();
}

toonBlauweDag();


/* ---------- Afspraken van vandaag ---------- */

function afspraakRegel(afspraak) {
  const regel = maak("div", "afspraak");
  regel.appendChild(maak("span", "tijd", afspraak.tijd ?? ""));
  regel.appendChild(maak("span", "omschrijving", afspraak.titel ?? ""));
  return regel;
}

async function laadAgenda() {
  const vak = $("agenda-afspraken");

  try {
    const response = await fetch("/api/agenda");
    if (!response.ok) throw new Error("Agenda ophalen mislukt: " + response.status);

    const afspraken = await response.json();

    const blauw = afspraken.some(afspraak =>
      afspraak.titel?.trim().toLowerCase() === "blauwe dag"
    );
    localStorage.setItem(blauweDagSleutel, String(blauw));
    toonBlauweDag();

    vak.replaceChildren(...afspraken.map(afspraakRegel));
  } catch (fout) {
    console.error("Agenda kon niet worden geladen:", fout);
  }
}


/* ---------- Taken: Priodingels en Doedingels ---------- */

function vinkje(label) {
  const vakje = maak("input", "actiepunt-vinkje");
  vakje.type = "checkbox";
  if (label) vakje.setAttribute("aria-label", label);
  return vakje;
}

// Doedingels: alleen in deze browser afgevinkt, niet in Google.
// Wat je vandaag afvinkt, blijft vandaag zichtbaar en is morgen weg.
function toonDoedingels(taken) {
  const lijst = $("doedingels-lijst");
  lijst.replaceChildren();

  taken.forEach(taak => {
    const vandaagSleutel = "doedingel-" + VANDAAG + "-" + taak.id;
    const afgerondSleutel = "doedingel-afgerond-" + taak.id;

    const vandaagAfgevinkt = localStorage.getItem(vandaagSleutel) === "true";
    const eerderAfgerond = localStorage.getItem(afgerondSleutel) === "true";
    if (eerderAfgerond && !vandaagAfgevinkt) return;

    const regel = maak("label", "afspraak");
    const vakje = vinkje();
    vakje.checked = vandaagAfgevinkt;
    regel.classList.toggle("voltooid", vakje.checked);

    vakje.addEventListener("change", () => {
      if (vakje.checked) {
        localStorage.setItem(vandaagSleutel, "true");
        localStorage.setItem(afgerondSleutel, "true");
      } else {
        localStorage.removeItem(vandaagSleutel);
        localStorage.removeItem(afgerondSleutel);
      }
      regel.classList.toggle("voltooid", vakje.checked);
    });

    regel.appendChild(vakje);
    regel.appendChild(maak("span", "omschrijving", taak.titel));
    lijst.appendChild(regel);
  });
}

// Priodingels: afvinken zet de taak ook in Google op afgerond.
const afgerondePriodingelsSleutel = "afgeronde-priodingels-" + VANDAAG;

function afgerondePriodingel(titel) {
  const regel = maak("div", "afspraak voltooid");
  const vakje = vinkje();
  vakje.checked = true;
  vakje.disabled = true;
  regel.appendChild(vakje);
  regel.appendChild(maak("span", "omschrijving", titel));
  return regel;
}

function openPriodingel(taak) {
  const regel = maak("div", "afspraak");
  const vakje = vinkje("Voltooi " + taak.titel);

  vakje.addEventListener("change", async () => {
    if (!vakje.checked) return;

    vakje.disabled = true;
    regel.classList.add("voltooid");

    try {
      const response = await fetch("/api/tasks/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: taak.id, lijstId: taak.lijstId })
      });

      if (!response.ok) throw new Error("Voltooien mislukt: " + response.status);

      // Bewaren zodat de taak vandaag zichtbaar blijft als afgerond
      const afgerond = lees(afgerondePriodingelsSleutel, []);
      if (!afgerond.some(item => item.id === taak.id)) {
        afgerond.push({ id: taak.id, titel: taak.titel });
        bewaar(afgerondePriodingelsSleutel, afgerond);
      }
    } catch (fout) {
      console.error(fout);
      vakje.checked = false;
      vakje.disabled = false;
      regel.classList.remove("voltooid");
      alert("Het actiepunt kon niet worden voltooid.");
    }
  });

  regel.appendChild(vakje);
  regel.appendChild(maak("span", "omschrijving", taak.titel));
  return regel;
}

function toonPriodingels(taken) {
  const vak = $("google-taken");
  vak.replaceChildren(...taken.map(openPriodingel));

  lees(afgerondePriodingelsSleutel, []).forEach(taak => {
    if (taken.some(open => open.id === taak.id)) return;
    vak.appendChild(afgerondePriodingel(taak.titel));
  });
}

async function laadTaken() {
  try {
    const response = await fetch("/api/tasks");
    if (!response.ok) throw new Error("Taken ophalen mislukt: " + response.status);

    // Een taak met een datum verschijnt pas vanaf die dag (en blijft tot hij af is)
    const alleTaken = (await response.json()).filter(taak =>
      !taak.datum || taak.datum.slice(0, 10) <= VANDAAG
    );
    const inLijst = naam => taak => taak.lijst?.toLowerCase() === naam;

    toonDoedingels(alleTaken.filter(inLijst("mijn taken")));

    toonPriodingels(
      alleTaken
        .filter(inLijst("openstaande actiepunten"))
        .filter(taak => !taak.status?.toLowerCase().includes("completed"))
    );
  } catch (fout) {
    $("google-taken").textContent = "Actiepunten konden niet worden geladen";
    console.error(fout);
  }
}


/* ---------- Weekagenda ---------- */

function maandagVan(datum) {
  return dagenErbij(datum, -((datum.getDay() + 6) % 7));
}

let weekMaandag = maandagVan(new Date());
let weekGeladen = false;

function toonWeekPeriode() {
  const zondag = dagenErbij(weekMaandag, 6);
  const formaat = { day: "numeric", month: "long" };

  $("week-periode").textContent =
    weekMaandag.toLocaleDateString("nl-NL", formaat) + " – " +
    zondag.toLocaleDateString("nl-NL", formaat) + " " + zondag.getFullYear();
}

async function laadWeek() {
  const inhoud = $("weekagenda-inhoud");
  const maandag = weekMaandag;

  toonWeekPeriode();
  inhoud.textContent = "Afspraken worden geladen...";

  try {
    const response = await fetch("/api/weekagenda?datum=" + datumSleutel(maandag));
    if (!response.ok) throw new Error("Weekagenda ophalen mislukt: " + response.status);

    const afspraken = await response.json();

    // Inmiddels al naar een andere week geklikt? Dan dit antwoord negeren.
    if (maandag !== weekMaandag) return;

    const dagen = [];
    for (let i = 0; i < 7; i++) {
      const datum = dagenErbij(maandag, i);
      const dag = maak("div", "weekagenda-dag");

      dag.appendChild(maak("h3", "", datum.toLocaleDateString("nl-NL", {
        weekday: "long",
        day: "numeric",
        month: "long"
      })));

      afspraken
        .filter(afspraak => afspraak.datum === datumSleutel(datum))
        .forEach(afspraak => dag.appendChild(afspraakRegel(afspraak)));

      dagen.push(dag);
    }

    inhoud.replaceChildren(...dagen);
    weekGeladen = true;
  } catch (fout) {
    inhoud.textContent = "De weekagenda kon niet worden geladen.";
    console.error(fout);
  }
}

$("week-vorige").addEventListener("click", () => {
  weekMaandag = dagenErbij(weekMaandag, -7);
  laadWeek();
});

$("week-volgende").addEventListener("click", () => {
  weekMaandag = dagenErbij(weekMaandag, 7);
  laadWeek();
});


/* ---------- Navigatie onderaan ---------- */

function wisselPagina(id) {
  const pagina = $(id);
  pagina.hidden = !pagina.hidden;
  if (!pagina.hidden) pagina.scrollIntoView({ behavior: "smooth" });
}

alsKnop($("nav-agenda"), () => {
  const pagina = $("weekagenda-pagina");
  const openen = pagina.hidden;

  pagina.hidden = !openen;
  document.body.classList.toggle("weekagenda-open", openen);

  if (openen && !weekGeladen) laadWeek();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

alsKnop($("nav-doedingels"), () => wisselPagina("doedingels-pagina"));
alsKnop($("nav-reflexel"), () => wisselPagina("reflexel-pagina"));


/* ---------- Reflexel ---------- */
// Reflexels staan in deze browser én in je account (Cloudflare KV).
// Bij elke wijziging worden ze samengevoegd, dus telefoon en computer
// vullen elkaar aan. Elke Reflexel heeft een tijdstip "bijgewerkt":
// de nieuwste versie wint.

const REFLEXELS = "vandagen-reflexels";
const ACTIEVE_REFLEXEL = "vandagen-actieve-reflexel";

const reflexelTekst = $("reflexel-tekst");
const reflexelDatum = $("reflexel-datum");
const bewaardVak = $("reflexel-bewaard");
const bewaardeTekst = $("reflexel-bewaarde-tekst");

// Het concept in het tekstvak: { id, datum, tekst, bijgewerkt }
let concept = lees(ACTIEVE_REFLEXEL, null);
if (concept?.tekst) reflexelTekst.value = concept.tekst;

function bewaarConcept() {
  bewaar(ACTIEVE_REFLEXEL, concept);
}

// Pas een id en datum vastleggen zodra je iets schrijft
function zorgVoorId() {
  if (!concept) concept = { tekst: "" };
  if (!concept.id) {
    concept.id = Date.now();
    concept.datum = reflexelDatum.value || VANDAAG;
  }
}

function toonReflexelGeschiedenis() {
  const knoppen = lees(REFLEXELS, []).slice().reverse().map(reflexel => {
    const [jaar, maand, dag] = String(reflexel.datum).split("-");
    const knop = maak("button", "", `${dag}-${maand}-${jaar}`);
    knop.type = "button";

    knop.addEventListener("click", () => {
      const actueel = lees(REFLEXELS, []).find(item => String(item.id) === String(reflexel.id));
      bewaardeTekst.value = (actueel ?? reflexel).tekst;
      bewaardVak.dataset.reflexelId = reflexel.id;
      bewaardVak.hidden = false;
      bewaardVak.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    return knop;
  });

  $("reflexel-overzicht").replaceChildren(...knoppen);
}

toonReflexelGeschiedenis();


/* Samenvoegen met je account */

// Per id blijft de nieuwste versie staan
function voegReflexelsSamen(hier, daar) {
  const lijst = new Map();
  for (const item of [...hier, ...daar]) {
    const huidig = lijst.get(String(item.id));
    if (!huidig || (item.bijgewerkt || 0) > (huidig.bijgewerkt || 0)) lijst.set(String(item.id), item);
  }
  return [...lijst.values()].sort((a, b) =>
    String(a.datum).localeCompare(String(b.datum)) || String(a.id).localeCompare(String(b.id))
  );
}

let syncBezig = null;
let syncOpnieuw = false;
let syncTimer = null;

function syncStatus(tekst) {
  $("reflexel-sync").textContent = tekst;
}

async function synchroniseer() {
  // Loopt er al een? Dan daarna nog één keer
  if (syncBezig) {
    syncOpnieuw = true;
    return syncBezig;
  }

  syncBezig = (async () => {
    try {
      const response = await fetch("/api/reflexels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reflexels: lees(REFLEXELS, []), actief: concept })
      });
      if (!response.ok) throw new Error("Status " + response.status);

      const samen = await response.json();
      if (!Array.isArray(samen?.reflexels)) throw new Error("Onverwacht antwoord");

      // Voor de zekerheid ook hier samenvoegen: wat op dit apparaat staat, gaat nooit verloren
      bewaar(REFLEXELS, voegReflexelsSamen(lees(REFLEXELS, []), samen.reflexels));

      // Nieuwer concept van een ander apparaat? Alleen overnemen als je nu niet typt.
      const ander = samen.actief;
      const nieuwer = (ander?.bijgewerkt || 0) > (concept?.bijgewerkt || 0);
      const hierLeeg = !concept?.tekst && ander?.tekst;
      if (ander && (nieuwer || hierLeeg) && document.activeElement !== reflexelTekst) {
        concept = ander;
        bewaarConcept();
        reflexelTekst.value = ander.tekst || "";
      }

      toonReflexelGeschiedenis();
      syncStatus("✓ Bewaard in je account");
    } catch (fout) {
      console.error("Reflexels samenvoegen mislukt:", fout);
      syncStatus("Even geen verbinding: je Reflexels staan op dit apparaat en worden later bijgewerkt.");
    } finally {
      syncBezig = null;
      if (syncOpnieuw) {
        syncOpnieuw = false;
        synchroniseer();
      }
    }
  })();

  return syncBezig;
}

function synchroniseerStraks() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(synchroniseer, 2000);
}

synchroniseer();

// Weer terug in de app (bijv. van een ander apparaat)? Even bijwerken.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") synchroniseer();
});


/* Schrijven */

reflexelTekst.addEventListener("input", () => {
  const tekst = reflexelTekst.value;
  if (!concept) concept = { id: null, datum: null, tekst: "" };
  if (tekst.trim()) zorgVoorId();

  concept.tekst = tekst;
  concept.bijgewerkt = Date.now();
  bewaarConcept();
  synchroniseerStraks();
});

reflexelDatum.addEventListener("change", () => {
  if (concept?.id && reflexelDatum.value) {
    concept.datum = reflexelDatum.value;
    concept.bijgewerkt = Date.now();
    bewaarConcept();
    synchroniseerStraks();
  }
});

// Huidige Reflexel afronden en een nieuwe beginnen
$("reflexel-nieuw").addEventListener("click", () => {
  const tekst = reflexelTekst.value.trim();
  bewaardVak.hidden = true;

  // Geen tekst? Dan hoeft er niets bewaard te worden.
  if (!tekst) return;

  zorgVoorId();
  const nu = Date.now();
  const reflexels = lees(REFLEXELS, []);
  reflexels.push({ id: concept.id, datum: concept.datum, tekst, bijgewerkt: nu });

  try {
    bewaar(REFLEXELS, reflexels);
    // Leeg concept, met tijdstip, zodat andere apparaten het ook leegmaken
    concept = { id: null, datum: null, tekst: "", bijgewerkt: nu };
    bewaarConcept();

    reflexelTekst.value = "";
    reflexelDatum.value = "";
    toonReflexelGeschiedenis();
    synchroniseer();
  } catch (fout) {
    alert("Bewaren is niet gelukt. Je tekst blijft staan.");
  }
});

// Wijzigingen in een bewaarde Reflexel opslaan
$("reflexel-wijzigingen-opslaan").addEventListener("click", () => {
  const id = bewaardVak.dataset.reflexelId;
  if (!id) return;

  const reflexels = lees(REFLEXELS, []);
  const reflexel = reflexels.find(item => String(item.id) === id);

  if (!reflexel) {
    alert("Deze Reflexel kon niet worden gevonden.");
    return;
  }

  reflexel.tekst = bewaardeTekst.value;
  reflexel.bijgewerkt = Date.now();

  try {
    bewaar(REFLEXELS, reflexels);
    synchroniseer();
  } catch (fout) {
    alert("Opslaan is niet gelukt.");
  }
});

// Kopiëren voor Rosebud
async function kopieer(tekst, meldingAlsLeeg) {
  if (!tekst.trim()) {
    if (meldingAlsLeeg) alert("Er staat nog geen tekst om te kopiëren.");
    return;
  }
  try {
    await navigator.clipboard.writeText(tekst);
  } catch (fout) {
    alert("Kopiëren is niet gelukt.");
  }
}

$("rosebud-kopieer").addEventListener("click", () => kopieer(reflexelTekst.value, true));
$("rosebud-bewaard-kopieer").addEventListener("click", () => kopieer(bewaardeTekst.value, false));


// Reservekopie: Reflexels als bestand bewaren en terugzetten
function reflexelMelding(tekst) {
  $("reflexel-melding").textContent = tekst;
}

$("reflexel-exporteren").addEventListener("click", () => {
  const reflexels = lees(REFLEXELS, []);
  const actief = lees(ACTIEVE_REFLEXEL, null);

  if (!reflexels.length && !actief?.tekst?.trim()) {
    reflexelMelding("Er zijn nog geen Reflexels om te bewaren.");
    return;
  }

  const inhoud = JSON.stringify({
    app: "Vandagen",
    soort: "reflexels",
    versie: 1,
    bewaardOp: new Date().toISOString(),
    reflexels,
    actieveReflexel: actief
  }, null, 2);

  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([inhoud], { type: "application/json" }));
  link.download = "vandagen-reflexels-" + VANDAAG + ".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);

  reflexelMelding(reflexels.length + " Reflexel" + (reflexels.length === 1 ? "" : "s") + " bewaard als bestand.");
});

function isReflexel(item) {
  return item && typeof item.tekst === "string" &&
    typeof item.datum === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.datum) &&
    (typeof item.id === "number" || typeof item.id === "string");
}

$("reflexel-importeren").addEventListener("change", async event => {
  const bestand = event.target.files[0];
  event.target.value = "";
  if (!bestand) return;

  let gegevens;
  try {
    gegevens = JSON.parse(await bestand.text());
  } catch (fout) {
    reflexelMelding("Dit bestand kon ik niet lezen.");
    return;
  }

  const binnen = Array.isArray(gegevens) ? gegevens : gegevens?.reflexels;
  if (!Array.isArray(binnen)) {
    reflexelMelding("In dit bestand staan geen Reflexels.");
    return;
  }

  // Samenvoegen: wat er al staat blijft staan, alleen nieuwe worden toegevoegd
  const reflexels = lees(REFLEXELS, []);
  const bekend = new Set(reflexels.map(item => String(item.id)));
  let toegevoegd = 0;

  binnen.filter(isReflexel).forEach(item => {
    if (bekend.has(String(item.id))) return;
    reflexels.push({ id: item.id, datum: item.datum, tekst: item.tekst, bijgewerkt: Number(item.bijgewerkt) || 0 });
    bekend.add(String(item.id));
    toegevoegd++;
  });

  // Een half geschreven Reflexel alleen terugzetten als het tekstvak leeg is
  const actief = gegevens?.actieveReflexel;
  let actiefTerug = false;
  if (isReflexel(actief) && actief.tekst.trim() && !reflexelTekst.value.trim()) {
    concept = { id: actief.id, datum: actief.datum, tekst: actief.tekst, bijgewerkt: Date.now() };
    bewaarConcept();
    reflexelTekst.value = actief.tekst;
    actiefTerug = true;
  }

  reflexels.sort((a, b) => a.datum.localeCompare(b.datum) || String(a.id).localeCompare(String(b.id)));

  try {
    bewaar(REFLEXELS, reflexels);
  } catch (fout) {
    reflexelMelding("Terugzetten is niet gelukt.");
    return;
  }

  toonReflexelGeschiedenis();
  synchroniseer();

  if (!toegevoegd && !actiefTerug) {
    reflexelMelding("Alle Reflexels uit dit bestand stonden er al.");
  } else {
    reflexelMelding(
      toegevoegd + " Reflexel" + (toegevoegd === 1 ? "" : "s") + " teruggezet" +
      (actiefTerug ? ", en je Reflexel van dat moment staat weer in het tekstvak." : ".")
    );
  }
});


/* ---------- Huidverzorging ---------- */

const huidStatussen = [
  { naam: "Rustig", afbeelding: "psoriasis-rustig.png" },
  { naam: "Onrustig", afbeelding: "psoriasis-onrustig.png" },
  { naam: "Ernstig", afbeelding: "psoriasis-ernstig.png" },
  { naam: "Zeer ernstig", afbeelding: "psoriasis-zeer ernstig.png" }
];

function leesStatus(sleutels, aantalFases) {
  for (const sleutel of sleutels) {
    const waarde = localStorage.getItem(sleutel);
    if (waarde !== null) {
      const status = Number(waarde);
      return Number.isInteger(status) && status >= 0 && status < aantalFases ? status : 0;
    }
  }
  return 0;
}

// Handen: vier fases (0 t/m 3). "psoriasis-status" is de oude naam.
let statusHanden = leesStatus(["psoriasis-status-handen", "psoriasis-status"], 4);
// Hoofdhuid: drie fases (0 t/m 2)
let statusHoofd = leesStatus(["psoriasis-status-hoofd"], 3);

function stapMetVinkje(tekst, aangevinkt, bijWijziging) {
  const label = document.createElement("label");
  const vakje = document.createElement("input");
  vakje.type = "checkbox";
  vakje.checked = aangevinkt;
  vakje.addEventListener("change", () => bijWijziging(vakje.checked));
  label.appendChild(vakje);
  label.appendChild(document.createTextNode(tekst));
  return label;
}

/* Handen */

const handSchemas = {
  "Rustig": {
    dermovate: "niet",
    overdag: "Na het handen wassen: verzorgingshandcrème of basiscrème",
    avond: "",
    advies: "Bij beginnende terugval terugschakelen volgens het afgesproken behandelplan."
  },
  "Onrustig": {
    dermovate: "weekend",
    overdag: "Overdag: basiscrème met 10% vaseline",
    avond: "Avond: zo nodig basiscrème met 10% vaseline",
    advies: "Naar fase 1 wanneer de huid 4 weken volledig rustig blijft zonder terugval."
  },
  "Ernstig": {
    dermovate: "om-de-dag",
    overdag: "Overdag: cetomacrogolcrème met 10% vaseline",
    avond: "Avond: cetomacrogolcrème met 20% vaseline en katoenen handschoenen",
    advies: "Naar fase 2 wanneer de huid 2 weken stabiel blijft, gladder wordt en geen nieuwe barstjes krijgt."
  },
  "Zeer ernstig": {
    dermovate: "dagelijks",
    overdag: "Overdag: cetomacrogolcrème met 10% vaseline",
    avond: "Avond: cetomacrogolcrème met 20% vaseline en katoenen handschoenen",
    advies: "Naar fase 3 wanneer de open kloven dicht zijn, de pijn weg is en de felle roodheid duidelijk is afgenomen (meestal na 1 tot 3 weken)."
  }
};

const DERMOVATE_HISTORIE = "dermovate-handen-historie";

function toonHandverzorging() {
  const status = huidStatussen[statusHanden].naam;
  const schema = handSchemas[status];

  const opslagSleutel = "handverzorging-" + VANDAAG;
  const afgevinkt = lees(opslagSleutel, {});
  const historie = lees(DERMOVATE_HISTORIE, {});

  const laatste = Object.keys(historie)
    .filter(datum => historie[datum] && datum <= VANDAAG)
    .sort()
    .pop();

  const weekdag = new Date().getDay();
  let dermovateDag = false;

  if (schema.dermovate === "dagelijks") dermovateDag = true;
  if (schema.dermovate === "weekend") dermovateDag = weekdag === 0 || weekdag === 6;
  if (schema.dermovate === "om-de-dag" && laatste) {
    // Vandaag al gedaan, of gisteren níet gedaan
    dermovateDag = Boolean(historie[VANDAAG]) || laatste < GISTEREN;
  }

  $("psoriasis-titel-handen").textContent =
    "Handverzorging – " + status + " (fase " + (statusHanden + 1) + ")";

  const stappen = $("psoriasis-stappen-handen");
  const advies = $("psoriasis-advies-handen");
  stappen.replaceChildren();
  advies.replaceChildren();

  function voegStapToe(sleutel, tekst) {
    const isDermovate = sleutel === "dermovate";
    const aangevinkt = isDermovate ? Boolean(historie[VANDAAG]) : Boolean(afgevinkt[sleutel]);

    stappen.appendChild(stapMetVinkje(tekst, aangevinkt, checked => {
      afgevinkt[sleutel] = checked;
      bewaar(opslagSleutel, afgevinkt);

      if (isDermovate) {
        historie[VANDAAG] = checked;
        bewaar(DERMOVATE_HISTORIE, historie);
        toonHandverzorging();
      }
    }));
  }

  if (dermovateDag) {
    const wanneer = { "Onrustig": " (alleen in het weekend)", "Ernstig": " (om de dag)" }[status] ?? "";
    voegStapToe("dermovate", "Ochtend: Dermovate + katoenen handschoenen, 30 minuten" + wanneer);
  }

  if (schema.dermovate === "om-de-dag" && !laatste) {
    stappen.appendChild(maak("p", "", "Leg eerst je laatste Dermovate-smeerdatum vast."));
  }

  if (schema.overdag) voegStapToe("overdag-" + status, schema.overdag);

  // Bij "Ernstig" alleen 's avonds smeren op een dag zonder Dermovate
  const avondVandaag = status !== "Ernstig" || (!dermovateDag && laatste && !historie[VANDAAG]);
  if (schema.avond && avondVandaag) voegStapToe("avond-" + status, schema.avond);

  if (dermovateDag) {
    advies.appendChild(maak("p", "",
      "Tussenpoos: 30 tot 60 minuten tussen Dermovate en de vette basiszalf."));
  }
  advies.appendChild(maak("p", "", schema.advies));

  // Laatste Dermovate-datum vastleggen of corrigeren
  const datumLabel = maak("label", "dermovate-label", "Laatste Dermovate-behandeling:");
  const datumVeld = maak("input", "dermovate-datum");
  datumVeld.type = "date";
  datumVeld.max = VANDAAG;
  datumVeld.value = laatste || "";

  datumVeld.addEventListener("change", () => {
    const gekozen = datumVeld.value;
    if (!gekozen || gekozen > VANDAAG) return;

    // Alles na de gekozen datum vervalt
    Object.keys(historie).forEach(datum => {
      if (datum > gekozen) delete historie[datum];
    });
    historie[gekozen] = true;
    bewaar(DERMOVATE_HISTORIE, historie);

    toonHandverzorging();
  });

  datumLabel.appendChild(datumVeld);
  advies.appendChild(datumLabel);
}

/* Hoofdhuid */

const hoofdWasdagen = {
  "Rustig": [1],        // maandag
  "Onrustig": [1, 4],   // maandag en donderdag
  "Ernstig": [1, 3, 5]  // maandag, woensdag en vrijdag
};

const hoofdOvergang = {
  "Rustig": "Bij beginnende terugval terugschakelen volgens het afgesproken behandelplan.",
  "Onrustig": "Naar fase 1 wanneer er geen plakaten, plekjes, roodheid of schilfers meer zijn en de hoofdhuid rustig is.",
  "Ernstig": "Naar fase 2 wanneer er geen grote plakaten meer zijn, alleen nog enkele kleine plekjes, en de roodheid en schilfers nauwelijks meer zichtbaar zijn."
};

function toonHoofdverzorging() {
  const status = huidStatussen[statusHoofd].naam;
  const wasdag = hoofdWasdagen[status].includes(new Date().getDay());
  const stappen = [];

  if (wasdag) {
    stappen.push({
      sleutel: "denorex",
      tekst: "Denorex Rx: inmasseren op nat haar, 5 minuten laten intrekken en goed uitspoelen."
    }, {
      sleutel: "cremespoeling",
      tekst: "Crèmespoeling Drs Leenarts: minimaal 1 minuut laten intrekken en goed uitspoelen."
    });
  }

  if (status === "Ernstig" || (status === "Onrustig" && wasdag)) {
    stappen.push({
      sleutel: "topicorte",
      tekst: "Topicorte emulsie: dun aanbrengen op de plakaten."
    });
  }

  $("psoriasis-stappen-hoofd").replaceChildren(...stappen.map(stap => {
    const sleutel = "psoriasis-hoofd-" + VANDAAG + "-" + stap.sleutel;
    return stapMetVinkje(stap.tekst, localStorage.getItem(sleutel) === "true",
      checked => localStorage.setItem(sleutel, String(checked)));
  }));

  $("psoriasis-titel-hoofd").textContent =
    "Hoofdhuidverzorging – " + status + " (fase " + (statusHoofd + 1) + ")";

  $("psoriasis-advies-hoofd").replaceChildren(
    maak("p", "", "Gebruik uitsluitend pure aloë vera gel om het haar te verzorgen en in model te brengen."),
    maak("p", "", hoofdOvergang[status])
  );
}

/* Status en panelen */

function toonHuidStatus(gebied, status) {
  const { naam, afbeelding } = huidStatussen[status];
  $("psoriasis-status-icoon-" + gebied).src = afbeelding;
  $("psoriasis-status-tekst-" + gebied).textContent = naam;
}

function toonHanden() {
  toonHuidStatus("handen", statusHanden);
  toonHandverzorging();
}

function toonHoofd() {
  toonHuidStatus("hoofd", statusHoofd);
  toonHoofdverzorging();
}

$("psoriasis-status-knop-handen").addEventListener("click", () => {
  statusHanden = (statusHanden + 1) % 4;
  localStorage.setItem("psoriasis-status-handen", statusHanden);
  toonHanden();
});

$("psoriasis-status-knop-hoofd").addEventListener("click", () => {
  statusHoofd = (statusHoofd + 1) % 3;
  localStorage.setItem("psoriasis-status-hoofd", statusHoofd);
  toonHoofd();
});

document.querySelectorAll(".psoriasis-gebied-knop").forEach(knop => {
  knop.addEventListener("click", () => {
    const paneel = $(knop.dataset.paneel);
    paneel.hidden = !paneel.hidden;
    knop.setAttribute("aria-expanded", String(!paneel.hidden));
  });
});

toonHanden();
toonHoofd();


/* ---------- Controle (alleen met ?controle in het adres) ---------- */
// Laat zien welke gegevens in deze browser bewaard zijn: alleen namen en
// aantallen, geen inhoud. Er wordt niets aangepast.

if (new URLSearchParams(location.search).has("controle")) {
  const sleutels = Object.keys(localStorage).sort();
  const regels = [
    "Adres: " + location.origin,
    "Aantal bewaarde gegevens: " + sleutels.length,
    ""
  ];

  const reflexelSleutels = sleutels.filter(s => s.toLowerCase().includes("reflex"));
  regels.push("Met 'reflex' in de naam: " + (reflexelSleutels.length ? "" : "geen"));
  reflexelSleutels.forEach(s => {
    const waarde = localStorage.getItem(s) || "";
    let aantal = "";
    try {
      const inhoud = JSON.parse(waarde);
      if (Array.isArray(inhoud)) aantal = " (" + inhoud.length + " stuks)";
    } catch (fout) { /* geen lijst */ }
    regels.push("• " + s + " – " + waarde.length + " tekens" + aantal);
  });

  // Groeperen op soort, met de oudste en nieuwste datum
  const groepen = {};
  sleutels.forEach(s => {
    const datum = s.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    const soort = s.replace(/\d{4}-\d{2}-\d{2}.*$/, "…").replace(/^(doedingel-afgerond-).*$/, "$1…");
    const groep = (groepen[soort] ||= { aantal: 0, datums: [] });
    groep.aantal++;
    if (datum) groep.datums.push(datum);
  });

  regels.push("", "Alle soorten gegevens:");
  Object.entries(groepen).forEach(([soort, { aantal, datums }]) => {
    datums.sort();
    const periode = datums.length ? "  (" + datums[0] + " t/m " + datums[datums.length - 1] + ")" : "";
    regels.push("• " + soort + "  ×" + aantal + periode);
  });

  const vak = maak("pre", "controle-overzicht", regels.join("\n"));
  vak.style.cssText = "white-space:pre-wrap;font-size:12px;background:#fff;border:1px solid #FC89A9;" +
    "border-radius:12px;padding:12px;margin:20px auto;max-width:760px;";
  document.body.prepend(vak);
}


/* ---------- Starten ---------- */

laadAgenda();
laadTaken();
