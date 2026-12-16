# Vandagen – app

Persoonlijke dagstructuur-app. Draait als Cloudflare Worker met statische bestanden.

## Mappen

- `public/` – alles wat in de browser komt (en alleen dat)
  - `index.html` – de pagina
  - `css/vandagen.css` – de opmaak
  - `js/vandagen.js` – de werking
  - `fonts/` – lettertype Nunito, zelf gehost (licentie: `OFL.txt`)
  - afbeeldingen (`.png`) en `manifest.json`
- `src/index.js` – worker die `/api/...` doorstuurt naar de Google-worker
- `google-worker/` – de Google-worker zelf (agenda en taken), met eigen `wrangler.jsonc`
- `ontwerp/` – afbeeldingen die (nog) niet gebruikt worden; worden niet gepubliceerd
- `wrangler.jsonc` – instellingen voor Cloudflare

## Branches

- `vandagen-productie` – de echte app
- `vandagen-test` – om eerst te proberen

Let op bij samenvoegen: `wrangler.jsonc` heeft per branch een eigen `name`.

## Google-worker

| Omgeving | App | Google-worker |
|---|---|---|
| Productie | `vandagen-productie` | `vandagen-google-productie` |
| Test | `vandagen-test` | `vandagen-google-test` |

De Google-worker heeft geen eigen openbaar adres (`workers_dev` en `preview_urls` staan uit).
Hij is alleen bereikbaar via de service binding vanuit de app.

Secrets (in Cloudflare instellen, nooit in de code): `GOOGLE_CALENDER_ICAL`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`.

In test staat `ALLEEN_LEZEN` op `"ja"`: afvinken van een Priodingel wordt dan nagebootst
en je echte taken in Google blijven staan.

## Waar gegevens staan

Afvinken en huidverzorging worden bewaard in de browser (localStorage) van het apparaat zelf.

Reflexels staan in de browser én in Cloudflare KV (`/api/reflexels`), per e-mailadres uit Cloudflare Access.
Bij elke wijziging voegt de worker samen op id; de versie met het nieuwste `bijgewerkt` wint.
De worker controleert het Access-token (`Cf-Access-Jwt-Assertion`) met de sleutels van het team in `ACCESS_TEAM`.

| Omgeving | KV-namespace |
|---|---|
| Productie | `vandagen-reflexels-productie` |
| Test | `vandagen-reflexels-test` |
Agenda en taken komen uit Google via de Google-worker.
