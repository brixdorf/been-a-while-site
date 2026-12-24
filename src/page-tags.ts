// Turns the pages' own short tags into full HTML while the site is built:
//   <app-screen name="today-idle" alt="..." />   an app screenshot
//   <stat-card name="month" ... />               a card cut out of a screenshot
//   <site-footer />                              the footer in footer.html
//   <play-store />                               the badge or "Coming soon", see play-store.ts

import { existsSync, readFileSync } from "node:fs";
import { ON_GOOGLE_PLAY } from "./play-store.ts";

const IMAGES = "./src/images/";

/** How wide a screen shows on the page, so the browser can fetch the right width. */
const SIZES: Record<string, string> = {
  row: "12rem",
  scene: "(min-width: 56rem) 300px, 60vw",
  reminder: "(min-width: 75rem) 25rem, (min-width: 56rem) 300px, 60vw",
};

type Attribute = (name: string) => string;

// Dark before light and AVIF before PNG: the browser takes the first one that suits it, and the
// light PNG in <img> when none does.
const sources = (srcset: (mode: string, type: string) => string, sizes = "") => `
  <source media="(prefers-color-scheme: dark)" type="image/avif" srcset="${srcset("dark", "avif")}" ${sizes} />
  <source media="(prefers-color-scheme: dark)" srcset="${srcset("dark", "png")}" ${sizes} />
  <source type="image/avif" srcset="${srcset("light", "avif")}" ${sizes} />`;

function appScreen(get: Attribute, size = "row") {
  if (!SIZES[size]) throw new Error(`<app-screen> has an unknown size: ${size}`);
  const sizes = `sizes="${SIZES[size]}"`;
  const file = (mode: string, type: string, width: number) =>
    `${IMAGES}${get("name")}-${mode}-${width}.${type}`;
  const srcset = (mode: string, type: string) =>
    `${file(mode, type, 300)} 300w, ${file(mode, type, 600)} 600w`;
  return `<picture>${sources(srcset, sizes)}
  <img src="${file("light", "png", 300)}" srcset="${srcset("light", "png")}" ${sizes}
    width="300" height="650" alt="${get("alt")}" loading="lazy" decoding="async" />
</picture>`;
}

function statCard(get: Attribute) {
  const file = (mode: string, type: string) => `${IMAGES}stat-${get("name")}-${mode}.${type}`;
  return `<picture class="${get("class")}">${sources(file)}
  <img src="${file("light", "png")}" width="${get("width")}" height="${get("height")}"
    alt="" loading="lazy" decoding="async" />
</picture>`;
}

const PLAY_BADGE = `<a
  class="play-badge"
  href="https://play.google.com/store/apps/details?id=app.brixdorf.beenawhile"
  ><img src="${IMAGES}google-play-badge.png" alt="Get it on Google Play" width="646" height="250"
/></a>`;

const COMING_SOON = `<p class="store-soon">Coming soon on Google Play</p>`;

export function expandPageTags(html: string, onGooglePlay = ON_GOOGLE_PLAY): string {
  const out = html
    .replaceAll("<play-store />", onGooglePlay ? PLAY_BADGE : COMING_SOON)
    .replace("<site-footer />", () => readFileSync("src/footer.html", "utf8"))
    .replace(/<(app-screen|stat-card)\s([^>]*)\/>/g, (tag, name: string, text: string) => {
      const attributes = new Map(
        [...text.matchAll(/([a-z]+)="([^"]*)"/g)].map((match) => [match[1], match[2]!]),
      );
      const get: Attribute = (attribute) => {
        const value = attributes.get(attribute);
        if (value === undefined) throw new Error(`${tag} needs ${attribute}="..."`);
        return value;
      };
      return name === "stat-card" ? statCard(get) : appScreen(get, attributes.get("size"));
    });
  const [left] = out.match(/<(app-screen|stat-card|site-footer|play-store)[^>]*>/) ?? [];
  if (left) throw new Error(`${left} must end with " />" and hold no other ">"`);
  // Vite leaves out a missing picture without a word, so check them all here.
  for (const [path] of out.matchAll(/\.\/src\/images\/[\w.-]+/g))
    if (!existsSync(path)) throw new Error(`There is no picture ${path}`);
  return out;
}
