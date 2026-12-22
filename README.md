# Been a While website

The website for [Been a While](https://github.com/brixdorf/been-a-while), a small Android app that picks a person you care about and reminds you to reach out.

Live at https://beenawhile.romitraj.dev. It has three pages:

- the home page (`index.html`)
- the privacy policy (`privacy.html`, served at `/privacy`; the app links to it)
- the "page not found" page (`404.html`)

It is a static site: plain HTML, CSS and TypeScript, built with [Vite+](https://viteplus.dev). Scroll motion uses [GSAP](https://gsap.com) with ScrollTrigger and SplitText, and [Lenis](https://lenis.dev) for smooth wheel scrolling. Visits are counted with Rybbit, on the live site only (`src/analytics.ts`). The site sets no cookies. The video at the top loads from YouTube only once play is pressed.

## Run it

You need [Vite+](https://viteplus.dev) (`vp`). It brings the Node.js version in `.node-version` and the pnpm version in `package.json`.

```sh
vp install        # install dependencies
vp dev            # local server with live reload
```

To see the site exactly as it runs live (with real `/privacy` and 404 handling and the same headers):

```sh
scripts/get-caddy.sh   # once: downloads Caddy into .tools/ and checks its checksum
vp build
SITE_ROOT="$PWD/dist" PORT=4173 .tools/caddy run --config Caddyfile
```

Then open http://localhost:4173.

## Check it

```sh
pnpm run check          # format, lint, type check and unit tests
pnpm run test:browser   # builds, then runs the browser tests in Chromium, Firefox, WebKit and a phone
```

The browser tests need Caddy (`scripts/get-caddy.sh`) and the Playwright browsers (`pnpm exec playwright install chromium firefox webkit`).

## How it fits together

- Write a phrase between tildes in a page, like `~made that call.~`, and the build draws a pen mark around it (`src/pen-marks.ts`). Short phrases get a circle, longer ones an underline.
- An app screenshot is one tag, like `<app-screen name="today-idle" alt="What it shows" />`, and the build turns it into the full picture code (`src/page-tags.ts`). `size` is only needed outside the moving rows: `scene` or `reminder`. The build stops if a picture is missing.
- The footer of every page is `src/footer.html`. The build puts it where a page says `<site-footer />`.
- `src/main.ts` draws the pen marks in as they come into view and runs the home page's scroll scenes. Large screens get the full motion with pinned scenes. Phones get lighter motion, with nothing pinned, and each animation waits until its section is properly in view. With reduced motion set, things only fade in.
- `Caddyfile` is the web server setup the live site uses. It serves `/privacy` from `privacy.html` with no redirect, gives unknown paths a real 404, and sets the security and cache headers. It keeps no access log, so visitors' IP addresses are never written down.
- `scripts/make-images.sh` makes the app screenshots in AVIF and PNG from the app repo's screenshot tests.

## Maintenance

**Update**

```sh
git switch -c update-YYYY-MM
vp upgrade            # Vite+ itself
vp outdated           # what has a newer version
vp update --latest    # update dependencies (versions stay pinned exactly)
pnpm audit            # must report no known vulnerabilities
pnpm run check
pnpm run test:browser
```

To update Caddy, change the version in `scripts/get-caddy.sh` and run it again. Read the changelog of every major version before taking it. Merge into `main` only when every check passes.

**Deploy**

Pushing `main` deploys. Dokploy builds the repo with Railpack, which serves `dist` with this repo's `Caddyfile`. There is no Dockerfile. The server answers `/health` for the health check. After replacing a file that browsers keep for a long time (anything outside `/assets/`, such as the favicon), purge the Cloudflare cache.

**What to check after a deploy**

- `/` and `/privacy` load, and `/no-such-page` shows the 404 page.
- PageSpeed Insights on mobile stays high.
- The sitemap (`/sitemap.xml`) is submitted in Google Search Console.

## Credits

- **Fonts**, all under the SIL Open Font License 1.1 (in `licences/`): Quicksand by Andrew Paglinawan (Reserved Font Name "Quicksand", so it is only converted to WOFF2, never cut down), Figtree by Erik Kennedy, and Caveat by Impallari Type.
- **Drawings** from [Humaaans](https://www.humaaans.com) by Pablo Stanley, CC0, taken from the app's drawables.
- **App screenshots and icon** from [Been a While](https://github.com/brixdorf/been-a-while), GPL-3.0-or-later.
- **Google Play badge** from [Google](https://play.google.com/intl/en_us/badges/), unmodified. Android, Google Play and the Google Play logo are trademarks of Google LLC.
- **Call and undo icons** from [Tabler Icons](https://tabler.io/icons), MIT (in `licences/`).
- **GSAP** by GreenSock, under its [Standard "No Charge" license](https://gsap.com/standard-license). GSAP is not open source. Its licence notices stay in the built files.
- **Lenis** by darkroom.engineering, MIT (in `licences/`).

## Licence

GPL-3.0-or-later. See `LICENSE`. GSAP keeps its own licence (see Credits).
