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
- `ontwerp/` – afbeeldingen die (nog) niet gebruikt worden; worden niet gepubliceerd
- `wrangler.jsonc` – instellingen voor Cloudflare

## Branches

- `vandagen-productie` – de echte app
- `vandagen-test` – om eerst te proberen

Let op bij samenvoegen: `wrangler.jsonc` heeft per branch een eigen `name`.

## Waar gegevens staan

Afvinken, Reflexels en huidverzorging worden bewaard in de browser (localStorage) van het apparaat zelf.
Agenda en taken komen uit Google via de worker `vandagen-google-productie`.
