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
