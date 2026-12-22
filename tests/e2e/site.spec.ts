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

    test("on a laptop nothing scrolls sideways, at any point down the page", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      await scrollThrough(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
    });

    test("the moving rows always reach past both edges", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      for (const width of [1440, 2560]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        const gaps = () =>
          page.locator("[data-row]").evaluateAll(
            (rows: HTMLElement[]) =>
              rows.filter((row) => {
                const x = new DOMMatrix(getComputedStyle(row).transform).m41;
                return x > 0 || x + row.offsetWidth < row.parentElement!.clientWidth;
              }).length,
          );
        // Waiting at the top each row is at one end of its slide, after the bottom at the other.
        await expect.poll(gaps).toBe(0);
        await scrollThrough(page);
        await expect.poll(gaps).toBe(0);
      }
    });

    test("the rows slide on a CSS scroll timeline where the browser has one, else by script", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await scrollThrough(page);
      const rows = await page.locator("[data-row]").evaluateAll((rows: HTMLElement[]) =>
        rows.map((row) => ({
          timeline: row.getAnimations().some((a) => a.timeline instanceof ViewTimeline),
          inline: row.style.transform,
        })),
      );
      const native = await page.evaluate(() =>
        CSS.supports("(animation-timeline: view()) and (animation-range: entry)"),
      );
      for (const row of rows) {
        // Script-driven rows make the browser repaint them on every frame of the scroll.
        if (native) expect(row).toEqual({ timeline: true, inline: "" });
        else expect(row.inline).not.toBe("");
      }
    });

    test("the rows fade out at their edges without a CSS mask", async ({ page }) => {
      await page.goto(path);
      // Firefox draws a gradient mask on the processor on every frame the rows move.
      const fades = await page
        .locator(".rows, .stats-row")
        .evaluateAll((els) =>
          els.map((el) => [
            getComputedStyle(el).maskImage,
            getComputedStyle(el, "::after").backgroundImage.includes("linear-gradient"),
          ]),
        );
      expect(fades).toEqual([
        ["none", true],
        ["none", true],
      ]);
    });

    test("one notch of the mouse wheel glides instead of jumping", async ({ page, isMobile }) => {
      test.skip(isMobile, "phones have no wheel and scroll natively");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        const seen: number[] = [];
        Object.assign(window, { seen });
        addEventListener("scroll", () => seen.push(scrollY));
      });
      await page.mouse.move(700, 450);
      await page.mouse.wheel(0, 300);
      await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(300);
      const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
      expect(seen.length).toBeGreaterThan(8);
      expect(seen[0]).toBeLessThan(150);
    });

    test("with reduced motion the wheel scrolls as the browser does", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.locator("html")).not.toHaveClass(/lenis/);
    });

    test("scroll-linked scenes keep up with the scroll instead of trailing it", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await scrollThrough(page);
      const spin = () =>
        page.locator(".ring").evaluate((el) => getComputedStyle(el).getPropertyValue("--spin"));
      // Halfway through the pinned ring scene.
      await page.evaluate(() => {
        const spacer = document.querySelector(".pick")!.parentElement!;
        scrollTo(0, spacer.offsetTop + spacer.offsetHeight / 2 - innerHeight / 2);
      });
      await page.waitForTimeout(150);
      const soon = await spin();
      await page.waitForTimeout(800);
      expect(await spin()).toBe(soon);
    });

    test("the hero's video slot grows as its own layer, not repainted every frame", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await expect(page.locator(".hero .video-slot")).toHaveCSS("will-change", "transform");
    });

    test("the lit person's ring fades in without repainting its shadow", async ({ page }) => {
      await page.goto(path);
      const avatar = page.locator(".ring .avatar.is-on");
      expect(await avatar.evaluate((el) => getComputedStyle(el).transitionProperty)).not.toContain(
        "box-shadow",
      );
      expect(await avatar.evaluate((el) => getComputedStyle(el, "::after").boxShadow)).not.toBe(
        "none",
      );
    });

    test("the headline starts rolling in from its first frame, none skipped", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 900 });
      // The first letter's opacity in the first frame it shows at all.
      await page.addInitScript(() => {
        const look = () => {
          const letter = document.querySelector(".hero-title .char");
          const opacity = letter ? Number(getComputedStyle(letter).opacity) : 0;
          if (opacity > 0) (window as unknown as { first: number }).first = opacity;
          else requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      });
      await page.goto(path);
      const first = await page.waitForFunction(
        () => (window as unknown as { first?: number }).first,
      );
      // Setting up the scenes once held up the first frames, so the roll-in began half done.
      expect(await first.jsonValue()).toBeLessThan(0.5);
    });

    test("every circle is hidden until it draws itself in", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      // Hidden means the whole mark lies in the gap between two dashes.
      const hidden = await page.locator("main .pen:not(.is-drawn) path").evaluateAll((paths) =>
        paths.map((path) => {
          const style = getComputedStyle(path);
          const [dash, gap] = style.strokeDasharray.split(",").map(parseFloat);
          const length = path.closest<HTMLElement>(".pen")!.offsetWidth * 2;
          const offset = parseFloat(style.strokeDashoffset);
          return offset >= dash! && offset + length <= dash! + gap!;
        }),
      );
      expect(hidden.length).toBeGreaterThan(3);
      expect(hidden).not.toContain(false);
      await scrollThrough(page);
      await expect.poll(() => page.locator("main .pen:not(.is-drawn)").count()).toBe(0);
    });

    test("a half drawn mark or word looks half drawn, not finished", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      await scrollThrough(page);
      await page.waitForTimeout(500);
      for (const [where, strokes] of [
        [".statement .pen", "path"],
        [".signature .write", "mask path"],
      ] as const) {
        const words = page.locator(where);
        await words.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(500);
        // Shows the stroke at one moment of its drawing: 1 is not begun, 0 is finished.
        const at = async (left: number) => {
          await words.evaluate(
            (el, [strokes, left]) => {
              for (const stroke of el.querySelectorAll<SVGPathElement>(strokes)) {
                stroke.style.transition = "none";
                const dash = parseFloat(getComputedStyle(stroke).strokeDasharray);
                stroke.style.strokeDashoffset = String(dash * left);
              }
            },
            [strokes, left] as const,
          );
          return words.screenshot({ animations: "allow" });
        };
        const looks = [await at(0), await at(0.25), await at(0.5), await at(0.75)];
        expect(new Set(looks.map((look) => look.toString("base64"))).size).toBe(4);
      }
    });

    test("handwriting is one unbroken stroke, drawn over a second or more", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(path);
      for (const word of await page.locator(".write").all()) {
        const strokes = word.locator("mask path");
        await expect(strokes).toHaveCount(1);
        expect((await strokes.getAttribute("d"))!.match(/M/g)).toHaveLength(1);
        await word.evaluate((el) => el.classList.add("is-drawn"));
        expect(
          await strokes.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
        ).toBeGreaterThanOrEqual(1);
      }
    });

    test("the handwriting writes itself in", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(path);
      await expect(page.locator("h1")).toContainText("been a while");
      const left = (where: string) =>
        page
          .locator(`${where} .write mask path`)
          .evaluateAll(
            (s) => s.filter((p) => parseFloat(getComputedStyle(p).strokeDashoffset) > 0).length,
          );
      expect(await left(".signature")).toBeGreaterThan(0);
      await expect.poll(() => left(".hero")).toBe(0);
      await scrollThrough(page);
      await expect.poll(() => left(".signature")).toBe(0);
    });

    test("hovering or tapping a reminder choice pops up its screen", async ({ page, hasTouch }) => {
      await page.goto(path);
      for (const [name, alt] of [
        ["Surprise me", /set to Surprise me/],
        ["I choose", /Your times screen/],
      ] as const) {
        const word = page.getByRole("button", { name });
        const shot = page.getByAltText(alt);
        await expect(shot).toBeHidden();
        if (hasTouch) await word.tap();
        else await word.hover();
        await expect(shot).toBeVisible();
        await expect(word).toHaveAttribute("aria-expanded", "true");
        if (hasTouch) await word.tap();
        else await page.mouse.move(0, 0);
        await expect(shot).toBeHidden();
      }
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

test("analytics never load on localhost, but are allowed for the live site", async ({
  page,
  request,
}) => {
  const asked: string[] = [];
  page.on("request", (sent) => asked.push(sent.url()));
  for (const path of ["/", "/privacy", "/no-such-page"]) {
    await page.goto(path, { waitUntil: "networkidle" });
    const policy = (await request.get(path)).headers()["content-security-policy"];
    expect(policy).toContain("script-src 'self' https://analytics.romitraj.dev;");
    expect(policy).toContain("connect-src 'self' https://analytics.romitraj.dev;");
  }
  expect(asked.filter((url) => !url.startsWith("http://localhost"))).toEqual([]);
});

test("on the live site every page loads the analytics script once", async ({ page, request }) => {
  // The built pages, answered under the live address; nothing reaches the real servers.
  const live = "https://beenawhile.romitraj.dev";
  const asked: string[] = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === live) {
      const answer = await request.get(url.pathname);
      return route.fulfill({
        status: answer.status(),
        headers: answer.headers(),
        body: await answer.body(),
      });
    }
    asked.push(url.href);
    return route.fulfill({ contentType: "text/javascript", body: "" });
  });
  for (const path of ["/", "/privacy", "/no-such-page"]) {
    asked.length = 0;
    await page.goto(live + path, { waitUntil: "networkidle" });
    expect(asked).toEqual(["https://analytics.romitraj.dev/api/script.js?siteId=c556b153b5ba"]);
  }
});

test("the privacy policy says how the website counts visits, before Changes", async ({ page }) => {
  await page.goto("/privacy");
  const headings = await page.locator("h2").allInnerTexts();
  expect(headings.indexOf("This website")).toBe(headings.indexOf("Changes") - 1);
});

test("the privacy policy has all its sections, in order", async ({ page }) => {
  await page.goto("/privacy");
  expect(await page.locator("h2").allInnerTexts()).toEqual([
    "In short",
    "On your phone",
    "Usage counts",
    "Feedback",
    "This website",
    "Servers",
    "Contact",
  ]);
});

test("the privacy policy reads in under a minute and never says I, me, my or we", async ({
  page,
}) => {
  await page.goto("/privacy");
  const text = await page.locator("main").innerText();
  // Adults read about 240 words a minute.
  expect(text.trim().split(/\s+/).length).toBeLessThan(240);
  expect(text).not.toMatch(/\b(I|I'm|me|my|we|our|us)\b/i);
  for (const fact of [
    "Romit Raj Sahu",
    "hi@romitraj.dev",
    "Resend",
    "Cloudflare",
    "Google backup",
    "Help improve the app",
    "5 years",
    "30 days",
  ])
    expect(text).toContain(fact);
});
