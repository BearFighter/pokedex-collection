# Pokédex Collection Tracker

A static, GitHub-Pages-ready Pokémon TCG collection tracker styled like a classic Pokédex.

## Features
- **Gated login** (client-side) with a closed-Pokédex login screen that animates open.
- **Collection tracking** backed by [TCGdex](https://tcgdex.dev/) card data (multi-language).
- **Evolution-chain sorting** (A–Z by chain), plus Pokédex-number and alphabetical sorting.
  - Divergent evolution families (e.g. Eevee) are split into separate branch chains.
- **Library search** to find cards and add printings you own.
- **Card scanner** (camera + OCR via Tesseract.js) with EN/KO/JA/ZH OCR options and manual set+number fallback.
- **Overview dashboard** showing totals, generation breakdown, top sets, and near-playable priorities.
- **Goals tab** for generation goals, set/master-set goals, and custom goals.
- **Export/Import** your collection as JSON.
- Data is stored locally in your browser (`localStorage`).

## Login
- Username: `damon`
- Password: `warmachinerox`

> Note: This is a static site. The login gate is client-side only (suitable for personal use on GitHub Pages, not for real security).

## Run locally
Just open `index.html` in a browser, or serve the folder with any static server.

## Deploy to GitHub Pages
1. Push this folder to a GitHub repo.
2. In repo settings, enable GitHub Pages (deploy from `main` branch, root).
3. Open the Pages URL.

## Data sources
- Card data: https://api.tcgdex.net/v2
- Evolution chains / sprites: https://pokeapi.co
