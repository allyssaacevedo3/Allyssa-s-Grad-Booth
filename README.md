# Imagined Brand Shop: booth site with Runway

This folder is a ready-to-deploy Vercel project:

- `index.html` is the game (the same page as the prototype).
- `api/generate.js` sends a visitor's answers to Runway's text-to-image API. It returns a task id.
- `api/status.js` checks that task until the image is ready.

The page shows the load sequence while Runway works. If generation fails, times out after 90 seconds, or the site has no key, the page falls back to the placeholder product shape. The game never breaks.

## Run it on your own laptop (private, uses your Runway plan credits)

The local server signs in to Runway MCP (https://mcp.runwayml.com/mcp) with your normal Runway account, so images use the same credits as the Runway app. No API key needed.

1. Install Node.js (the LTS version) from https://nodejs.org.
2. Download this repo (Code → Download ZIP on GitHub) and unzip it.
3. Open Terminal, type `cd ` (with a space), drag the folder into the window, and press Enter.
4. Run `npm install` (once), then `npm start`.
5. The first time, a Runway sign-in page opens. Sign in and allow access. The sign-in is saved in `.runway-mcp.json` on this laptop only.
6. Open http://localhost:3000. Only this computer can reach it. Errors print in the Terminal window.

Optional settings go in a `.env` file (see `.env.example`), such as `RUNWAY_MCP_MODEL=nano-banana-2-lite`. `npm run tools` prints every tool Runway offers and its settings.

## Reference images (keeps every image in your look)

Drop images into the folders under `references/` in the booth folder (the booth creates them the first time it runs):

- `references/styles/studio/`, `editorial/`, `lifestyle/`, `flatlay/`, `macro/`, `flash/`: 3 to 5 images per photography style.
- `references/products/salt/`, `hair/`, `book/`, `film/`, `event/`, `app/`: 1 to 2 images of each product shape.
- `references/label/<style>/`: label designs for one photography style, such as a serif label for editorial and a mono label for flash. One is picked at random each time.
- `references/label/`: a shared label, used for any style whose label folder is empty. A file with "template" in its name is used first.

The booth uploads new or changed images to Runway on its own, once each, and sends 2 random style images, 1 product image, and the label with every generation. You don't need to restart it. See them all at http://localhost:3000/references. Set `REF_STYLE_COUNT=3` in `.env` to send more style images. Reference images stay on your laptop and are never committed to GitHub.

## Visual synonyms (word bank)

`word-bank.csv` in the booth folder has two columns: `word` and `cues`. When a visitor's place/memory or verb contains a word from the list (for example "basement" or "rock out"), its cues are added to the image prompt. Similar words (snug, cabin, unwind) are mapped to the closest bank word by one short call to the "Booth visual synonyms" workflow in Runway (about 3 credits and a few seconds), and that word's cues are used exactly as written. Only if nothing in the bank is related does it write new cues. Visitors never see it. Edit the spreadsheet in Numbers or Excel and export as CSV with the same name. Changes apply to the next brand, no restart needed. If that call fails or takes longer than 20 seconds, only exact matches are used.

## Hosting on Vercel (public, optional)

1. **Get a Runway API key.** Sign in at https://dev.runway.com, create a project, and create an API key. API credits are bought in that developer portal, at $0.01 per credit. `gen4_image` costs about 5 credits for a 720p image and 8 for 1080p, so roughly 5 to 8 cents per visitor. Your regular Runway app plan may not include API credits.
2. **Add the key to Vercel.** Open the project in Vercel, go to *Settings → Environment Variables*, and add `RUNWAYML_API_SECRET` with your key as the value. Never paste the key into the page.
3. **Redeploy** the site so the functions pick up the key.

## Optional settings (environment variables)

- `RUNWAY_MODEL`: defaults to `gen4_image`.
- `RUNWAY_RATIO`: defaults to `1080:1080` (square). If Runway rejects it, try `1024:1024` or `720:720`. `720:720` is also cheaper.

## How the prompt is built

The prompt uses the photo style, the category, and the visitor's color, feeling, and "why." For example:

> Editorial product photography, dark moody background, dramatic hard light, deep shadows. A hardcover book, moss color palette, evoking the feeling of a late-night drive, made to help people daydream. Unbranded product, no text, no letters, no logos.

The brand name is **not** sent to Runway. Image models misspell text, so the page adds the name on top in your type.

## Known limits

- Typed-in words go through a basic blocklist. Review it before the show.
- The archive saves on the booth device only, using browser storage. Runway image links may expire after a while. A shared, permanent archive would be the next step.
- I couldn't test the code against Runway's live API, because that needs your key. If the first real run fails, the function logs in Vercel (Project → Logs) will show Runway's error message.
