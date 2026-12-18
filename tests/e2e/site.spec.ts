import { expect, test, type Page } from "@playwright/test";

const homes = ["/"];

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

// Scrolls to the bottom a half screen at a time, a frame apart, as a reader would.
async function scrollThrough(page: Page) {
  await page.evaluate(async () => {
    const frame = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (let y = 0; y < document.documentElement.scrollHeight; y += innerHeight / 2) {
      scrollTo(0, y);
      await frame();
    }
  });
}

for (const path of homes) {
  test.describe(`home ${path}`, () => {
    test("loads with no errors and no stray tildes", async ({ page }) => {
      const errors = collectErrors(page);
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(page.locator("h1")).toBeVisible();
      expect(await page.locator("main").innerText()).not.toContain("~");
      expect(errors).toEqual([]);
    });

    test("every image loads", async ({ page }) => {
      await page.goto(path);
      // Images in the moving rows never hold still, so scroll as a reader would instead of
      // waiting on each image.
      await scrollThrough(page);
      await expect
        .poll(() =>
          page
            .locator("img")
            .evaluateAll((imgs: HTMLImageElement[]) =>
              imgs.filter((img) => !(img.complete && img.naturalWidth > 0)).map((img) => img.src),
            ),
        )
        .toEqual([]);
    });

    test("nothing is wider than the screen", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });

    test("a pen mark draws itself in once it is seen", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(path);
      const mark = page.locator(".pen").last();
      const offset = () =>
        mark.locator("path").evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset));
      expect(await offset()).toBeGreaterThan(0);
      await mark.scrollIntoViewIfNeeded();
      await expect.poll(offset).toBe(0);
    });

    test("a pen mark on screen at load draws in and stays drawn", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(path);
      const first = page.locator(".pen").first().locator("path");
      await expect
        .poll(() => first.evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset)))
        .toBe(0);
    });

    test("pen marks are already drawn with reduced motion", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      const path0 = page.locator(".pen").last().locator("path");
      expect(await path0.evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset))).toBe(0);
    });

    test("with reduced motion nothing is pinned and every part ends up fully shown", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await scrollThrough(page);
      expect(await page.locator(".pin-spacer").count()).toBe(0);
      const parts = page.locator("main :is([data-rise], [data-lines], h2, .statement > span)");
      await expect
        .poll(() =>
          parts.evaluateAll(
            (els) => els.filter((el) => getComputedStyle(el).opacity !== "1").length,
          ),
        )
        .toBe(0);
    });

    test("on a phone the hero shows at once, with nothing pinned", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      const hero = page.locator(".hero-title");
      expect(await hero.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
      await scrollThrough(page);
      expect(await page.locator(".pin-spacer").count()).toBe(0);
    });

    test("on a large screen the headline arrives and the scenes pin", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      const letters = page.locator(".hero-title .char");
      expect(await letters.count()).toBeGreaterThan(0);
      await expect
        .poll(() =>
          letters.evaluateAll((els) => els.every((el) => getComputedStyle(el).opacity === "1")),
        )
        .toBe(true);
      expect(await page.locator(".pin-spacer").count()).toBeGreaterThan(0);
    });

    test("dark mode uses the app's dark colours and dark screenshots", async ({ page }) => {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(path);
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(background).toBe("rgb(26, 23, 24)");
      const shot = page.locator(".phone img").first();
      await shot.scrollIntoViewIfNeeded();
      await expect
        .poll(() => shot.evaluate((img: HTMLImageElement) => img.currentSrc))
        .toContain("-dark-");
    });
  });
}

test("the privacy policy answers at /privacy with no redirect", async ({ page }) => {
  const response = await page.goto("/privacy");
  expect(response?.status()).toBe(200);
  expect(response?.request().redirectedFrom()).toBeNull();
  expect(new URL(page.url()).pathname).toBe("/privacy");
  await expect(page.locator("h1")).toHaveText("Privacy policy");
});

test("the privacy policy has a real date, not a placeholder", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.locator(".updated")).toHaveText(/Updated \d{1,2} [A-Z][a-z]+ \d{4}$/);
});

test("robots.txt blocks nothing and points to the sitemap", async ({ request }) => {
  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  const text = await robots.text();
  expect(text).not.toMatch(/Disallow:\s*\S/);
  expect(text).toContain("Sitemap: https://beenawhile.romitraj.dev/sitemap.xml");
});

test("the sitemap lists the home page and the privacy policy", async ({ request }) => {
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(locs).toEqual([
    "https://beenawhile.romitraj.dev/",
    "https://beenawhile.romitraj.dev/privacy",
  ]);
});

test("an unknown path gets a real 404 page", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toHaveText("Page not found");
});

test("every page, the 404 page too, gets the security headers", async ({ request }) => {
  for (const path of ["/", "/privacy", "/no-such-page"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["server"]).toBeUndefined();
  }
});

test("the built script keeps GSAP's licence notice", async ({ page, request }) => {
  await page.goto("/");
  const src = await page.locator("script[type=module]").first().getAttribute("src");
  const script = await (await request.get(src!)).text();
  expect(script).toContain("@license Copyright 2008-2026, GreenSock");
});

test("only the home page loads GSAP", async ({ page }) => {
  for (const path of ["/privacy", "/no-such-page"]) {
    const scripts: Promise<string>[] = [];
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") scripts.push(response.text());
    });
    await page.goto(path);
    for (const script of await Promise.all(scripts)) expect(script).not.toContain("GreenSock");
    page.removeAllListeners("response");
  }
});

test("the footer links to the privacy policy and the source code", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer.getByRole("link", { name: "Privacy policy" })).toHaveAttribute(
    "href",
    "/privacy",
  );
  await expect(footer.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/brixdorf/been-a-while",
  );
});
