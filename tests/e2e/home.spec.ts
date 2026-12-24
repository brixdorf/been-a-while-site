import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ON_GOOGLE_PLAY } from "../../src/play-store.ts";

declare global {
  // What a test's own script in the page writes down, for the test to read afterwards.
  interface Window {
    seen: number[];
  }
}

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

// Motion is on unless a test asks for reduced motion: that is how Playwright's browsers start.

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

// How far the page can be scrolled sideways, in pixels.
const sidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// Goes part of the way through a pinned section, 0 to 1. GSAP wraps what it pins in a taller box,
// and scrolling past that box is what plays the scene.
const goThrough = (page: Page, section: string, part: number) =>
  page.evaluate(
    ([section, part]) => {
      const el = document.querySelector<HTMLElement>(section)!;
      const box = el.closest<HTMLElement>(".pin-spacer") ?? el;
      scrollTo(0, box.offsetTop + (box.offsetHeight - innerHeight) * part);
    },
    [section, part] as const,
  );

// Goes to the end of the reminders scene and waits until its two choices have glided in: a click
// on something still moving would make Playwright scroll the page to try again.
async function showReminderChoices(page: Page) {
  await scrollThrough(page);
  await goThrough(page, ".reminders", 1);
  const choices = page.locator(".duo");
  await expect(choices).toHaveCSS("opacity", "1");
  await expect.poll(() => choices.evaluate((el) => el.getAnimations().length)).toBe(0);
}

// Which of the two lines under "No more I'll call later" are lit.
const litLines = (page: Page) =>
  page
    .locator(".beat")
    .evaluateAll((els) => els.map((el) => el.classList.contains("is-on")).join());

test("loads with no errors and no stray tildes", async ({ page }) => {
  const errors = collectErrors(page);
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  await expect(page.locator("h1")).toBeVisible();
  expect(await page.locator("main").innerText()).not.toContain("~");
  expect(errors).toEqual([]);
});

test("every image loads", async ({ page }) => {
  await page.goto("/");
  // Images in the moving rows never hold still, so scroll as a reader would instead of
  // waiting on each image.
  await scrollThrough(page);
  await expect
    .poll(() =>
      page.locator("img").evaluateAll((imgs: HTMLImageElement[]) =>
        imgs
          // Phones leave most of the rows' screens out, so those are never fetched.
          .filter((img) => img.checkVisibility())
          .filter((img) => !(img.complete && img.naturalWidth > 0))
          .map((img) => img.src),
      ),
    )
    .toEqual([]);
});

test("nothing is wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  expect(await sidewaysScroll(page)).toBe(0);
});

test("on a laptop nothing scrolls sideways, at any point down the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  await scrollThrough(page);
  expect(await sidewaysScroll(page)).toBe(0);
});

test("the moving rows always reach past both edges", async ({ page }) => {
  for (const width of [1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const seen: number[] = [];
    window.seen = seen;
    addEventListener("scroll", () => seen.push(scrollY));
  });
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(300);
  const seen = await page.evaluate(() => window.seen);
  expect(seen.length).toBeGreaterThan(8);
  expect(seen[0]).toBeLessThan(150);
});

test("with reduced motion the wheel scrolls as the browser does", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/lenis/);
});

test("scroll-linked scenes keep up with the scroll instead of trailing it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await scrollThrough(page);
  const spin = () =>
    page.locator(".ring").evaluate((el) => getComputedStyle(el).getPropertyValue("--spin"));
  // Halfway through the pinned ring scene.
  await goThrough(page, ".pick", 0.5);
  await page.waitForTimeout(150);
  const soon = await spin();
  await page.waitForTimeout(800);
  expect(await spin()).toBe(soon);
});

test("the hero's video slot grows as its own layer, not repainted every frame", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".hero .video-slot")).toHaveCSS("will-change", "transform");
});

test("the lit person's ring fades in without repainting its shadow", async ({ page }) => {
  await page.goto("/");
  const avatar = page.locator(".ring .avatar.is-on");
  expect(await avatar.evaluate((el) => getComputedStyle(el).transitionProperty)).not.toContain(
    "box-shadow",
  );
  expect(await avatar.evaluate((el) => getComputedStyle(el, "::after").boxShadow)).not.toBe("none");
});

test("the headline starts rolling in from its first frame, none skipped", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // The first letter's opacity in the first frame it shows at all.
  await page.addInitScript(() => {
    const look = () => {
      const letter = document.querySelector(".hero-title .char");
      const opacity = letter ? Number(getComputedStyle(letter).opacity) : 0;
      if (opacity > 0) window.seen = [opacity];
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto("/");
  const first = await page.waitForFunction(() => window.seen?.[0]);
  // Setting up the scenes once held up the first frames, so the roll-in began half done.
  expect(await first.jsonValue()).toBeLessThan(0.5);
});

test("every circle is hidden until it draws itself in", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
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
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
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
  await page.goto("/");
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
  await page.goto("/");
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

test("on a laptop, hovering or tapping a reminder choice pops up its screen", async ({
  page,
  hasTouch,
}) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  await showReminderChoices(page);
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
    // Beside the words, never over them: the first on the right, the second on the left.
    // Its top is on the screen, and it is wide enough to read.
    const place = () =>
      page.evaluate(() => {
        const box = (where: string) => document.querySelector(where)!.getBoundingClientRect();
        const phone = box(".pop-shot.is-open");
        const words = box(".duo > p");
        if (phone.top < 0 || phone.left < 0 || phone.right > innerWidth) return "cut off";
        if (phone.bottom > innerHeight) return "cut off";
        if (phone.width < 350) return "too small to read";
        return phone.left >= words.right ? "right" : phone.right <= words.left ? "left" : "over";
      });
    await expect.poll(place).toBe(name === "Surprise me" ? "right" : "left");
    if (hasTouch) await word.tap();
    else await page.mouse.move(0, 0);
    await expect(shot).toBeHidden();
  }
});

for (const [width, height, reducedMotion] of [
  [1920, 917, "no-preference"],
  [1536, 730, "no-preference"],
  [1280, 560, "no-preference"],
  [1920, 1080, "no-preference"],
  [1536, 730, "reduce"],
] as const) {
  test(`a reminder screen is a whole, slim phone at ${width} by ${height}, motion ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await showReminderChoices(page);
    for (const name of ["Surprise me", "I choose"]) {
      await page.getByRole("button", { name }).click();
      const phone = page.locator(".pop-shot.is-open");
      await expect.poll(() => phone.evaluate((el) => el.getAnimations().length === 0)).toBe(true);
      const look = await phone.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        const img = el.querySelector("img")!;
        const shape = (picture: Element) => picture.clientHeight / picture.clientWidth;
        // Anything round it that clips would slice it, or its shadow, in a straight line.
        const clips = [];
        for (let up = el.parentElement!; up !== document.body; up = up.parentElement!)
          if (getComputedStyle(up).overflowY !== "visible") clips.push(up.className);
        return {
          whole: top >= 0 && bottom <= innerHeight,
          clips,
          // The same tall shape as the phone in "No more I'll call later".
          slim: Math.abs(shape(img) - shape(document.querySelector(".hi-scene img")!)) < 0.02,
          frame: el.clientHeight - img.clientHeight,
        };
      });
      expect(look).toEqual({ whole: true, clips: [], slim: true, frame: 0 });
    }
  });
}

test("on a phone both reminder screens show, and the chosen one comes in front", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const front = () =>
    page
      .locator(".pop-shot")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).zIndex === "1"));
  const choices = page.locator(".pop-word");
  await expect.poll(front).toEqual([true, false]);
  // The two lines rise as they come into view; a click before that would miss them.
  await page.locator(".pop-shots").evaluate((el) => el.scrollIntoView({ block: "center" }));
  for (const line of await page.locator(".pop-line").all())
    await expect(line).toHaveCSS("opacity", "1");
  await choices.nth(1).click();
  await expect.poll(front).toEqual([false, true]);
  await expect(choices.nth(1)).toHaveAttribute("aria-expanded", "true");
  await choices.nth(0).click();
  await expect.poll(front).toEqual([true, false]);
  // Neither lies over the phones of the sections above and below.
  const box = (where: string) =>
    page.locator(where).evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top, bottom };
    });
  const pair = await box(".pop-shots");
  expect(pair.top).toBeGreaterThan((await box(".pick .phone")).bottom);
  expect(pair.bottom).toBeLessThan((await box(".say-hi h2")).top);
});

test("on a laptop the reminders heading is alone, then makes way for the two choices", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 730 });
  await page.goto("/");
  await page.evaluate(async () => {
    await document.fonts.ready;
    const both: number[] = [];
    window.seen = both;
    const shown = (where: string) =>
      Number(getComputedStyle(document.querySelector(where)!).opacity);
    const look = () => {
      both.push(Math.min(shown(".reminders-track"), shown(".duo")));
      requestAnimationFrame(look);
    };
    look();
  });
  const shown = () =>
    page.evaluate(() =>
      [".reminders-track", ".duo"].map(
        (where) => getComputedStyle(document.querySelector(where)!).opacity,
      ),
    );
  const goTo = (part: number) => goThrough(page, ".reminders", part);
  await goTo(0.3);
  await page.waitForTimeout(700);
  expect(await shown()).toEqual(["1", "0"]);
  // Straight to the end: the circle is still drawn whole before the heading goes.
  await goTo(1);
  await expect(page.locator(".reminders .pen")).toHaveClass(/is-drawn/);
  expect(await shown()).toEqual(["1", "0"]);
  await expect.poll(shown).toEqual(["0", "1"]);
  const offCentre = await page.evaluate(() => {
    const { top, bottom } = document.querySelector(".duo > p")!.getBoundingClientRect();
    return Math.abs((top + bottom) / 2 - innerHeight / 2);
  });
  expect(offCentre).toBeLessThan(10);
  // Back again, and turning round halfway through the change.
  await goTo(0.3);
  await page.waitForTimeout(200);
  await goTo(1);
  await page.waitForTimeout(500);
  await goTo(0.3);
  await expect.poll(shown).toEqual(["1", "0"]);
  const both = await page.evaluate(() => window.seen);
  expect(Math.max(...both)).toBe(0);
});

test("turning a tablet from wide to tall and back leaves nothing of the other layout behind", async ({
  page,
}) => {
  const wide = { width: 1000, height: 700 };
  const tall = { width: 700, height: 1000 };
  await page.setViewportSize(wide);
  await page.goto("/");
  await showReminderChoices(page);
  await page.setViewportSize(tall);
  await expect(page.locator(".pin-spacer .reminders")).toHaveCount(0);
  // No empty stretch stays under the hero, where it was once held still.
  expect(
    await page
      .locator(".hero")
      .evaluate((el: HTMLElement) => el.parentElement!.offsetHeight - el.offsetHeight),
  ).toBe(0);
  // The heading is centred again, not left on one line at the side.
  const words = () =>
    page.locator(".reminders-title").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { left, right } = range.getBoundingClientRect();
      return Math.abs((left + right) / 2 - innerWidth / 2);
    });
  await expect.poll(words).toBeLessThan(20);
  // Reaching the choices with the keyboard no longer jumps to where the scene once ended.
  const word = page.getByRole("button", { name: "Surprise me" });
  await word.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  await word.focus();
  await page.waitForTimeout(300);
  expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThan(50);
  // Wide again: the choices still come, though the circle was already drawn.
  await word.blur();
  await page.setViewportSize(wide);
  await expect(page.locator(".pin-spacer .reminders")).toHaveCount(1);
  await showReminderChoices(page);
});

test("tabbing to a reminder choice brings the choices into view", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "Safari's Tab key skips buttons by default");
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/");
  const word = page.getByRole("button", { name: "Surprise me" });
  // The last thing in the hero that takes the focus: the badge, or the video before the app is out.
  await page.locator(".hero").locator("a, button").last().focus();
  await page.keyboard.press("Tab");
  await expect(word).toBeFocused();
  await expect(page.locator(".duo")).toHaveCSS("opacity", "1");
  await expect(word).toBeInViewport();
});

for (const [device, width, height] of [
  ["laptop", 1440, 800],
  ["phone", 390, 844],
] as const) {
  test(`on a ${device} the end of the headline follows the handwriting`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    // How much of the handwriting was left whenever the words after it could be seen.
    await page.addInitScript(() => {
      const left: number[] = [];
      window.seen = left;
      const look = () => {
        const end = document.querySelector(".hero-b");
        const letter = end?.querySelector(".char");
        const seen =
          end &&
          getComputedStyle(end.parentElement!).opacity !== "0" &&
          getComputedStyle(end).opacity !== "0" &&
          (!letter || getComputedStyle(letter).opacity !== "0");
        const stroke = document.querySelector(".hero .write mask path");
        if (seen && stroke) left.push(parseFloat(getComputedStyle(stroke).strokeDashoffset));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.goto("/");
    await expect(page.locator(".hero .pen")).toHaveClass(/is-drawn/);
    const left = await page.evaluate(() => window.seen);
    expect(Math.max(...left)).toBeLessThan(0.15);
  });
}

test("on a phone each heading waits until it is properly in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const headings = page.locator("main h2[data-lines], .reminders-title");
  expect(await headings.count()).toBe(5);
  for (const heading of await headings.all()) {
    const putAt = (part: number) =>
      heading.evaluate(
        (el, part) => scrollBy(0, el.getBoundingClientRect().top - innerHeight * part),
        part,
      );
    const shown = () =>
      heading
        .locator("div, .pen")
        .first()
        .evaluate((el) => getComputedStyle(el).opacity);
    await putAt(0.8);
    await page.waitForTimeout(200);
    expect(await shown()).toBe("0");
    await putAt(0.6);
    await expect.poll(shown).toBe("1");
  }
});

test("the two lines under No more I'll call later light up in turn, always easy to read", async ({
  page,
  isMobile,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  await page.goto("/");
  const lit = () => litLines(page);
  expect(await lit()).toBe("false,false");
  await scrollThrough(page);
  await page.evaluate((isMobile) => {
    const scene = document.querySelector<HTMLElement>(isMobile ? ".hi-scene" : ".say-hi")!;
    const { top, height } = scene.getBoundingClientRect();
    scrollTo(0, scrollY + top + height / 2 - innerHeight / 2 - (isMobile ? 0 : 200));
  }, isMobile);
  if (!isMobile) await expect.poll(lit).toBe("true,false");
  for (const line of await page.locator(".beat").all())
    await expect(line).toHaveCSS("color", "rgb(30, 31, 36)");
});

test("the line between the two round icons runs from one's middle to the other's, behind them", async ({
  page,
}) => {
  for (const width of [360, 412, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const line = await page.evaluate(() => {
      const icons = [...document.querySelectorAll(".beat-icon")].map((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return (top + bottom) / 2;
      });
      const [first, second] = [...document.querySelectorAll(".beat")].map((el) => ({
        box: el.getBoundingClientRect(),
        style: getComputedStyle(el, "::before"),
      }));
      const from = first!.box.top + parseFloat(first!.style.top);
      const joinA = from + parseFloat(first!.style.height);
      const joinB = second!.box.top + parseFloat(second!.style.top);
      const to = joinB + parseFloat(second!.style.height);
      return {
        starts: Math.abs(from - icons[0]!) < 1.5,
        ends: Math.abs(to - icons[1]!) < 1.5,
        whole: joinA >= joinB,
        behind: [first!.style.zIndex, second!.style.zIndex],
      };
    });
    expect(line).toEqual({ starts: true, ends: true, whole: true, behind: ["-1", "-1"] });
  }
});

test("on a phone the call plays through by itself, each line in its turn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const lit = () => litLines(page);
  await page.locator(".hi-scene").evaluate((el) => {
    scrollBy(0, el.getBoundingClientRect().bottom - innerHeight * 0.85);
  });
  await expect.poll(lit).toBe("true,false");
  await expect.poll(lit, { timeout: 10_000 }).toBe("false,true");
});

test("on a phone every picture comes below the words it belongs to", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [360, 390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    const above = await page.evaluate(() => {
      const pictures = "picture, .ring, .video-slot, .hi-scene";
      const words = "h1, h2, p, li, .more, .play-badge";
      return [...document.querySelectorAll("main section")]
        .filter((section) => {
          const scenes = [...section.querySelectorAll(pictures)].filter((el) =>
            el.checkVisibility(),
          );
          const text = [...section.querySelectorAll(words)].filter(
            (el) => el.checkVisibility() && !el.closest("[aria-hidden]"),
          );
          const lowest = Math.max(...text.map((el) => el.getBoundingClientRect().bottom));
          return scenes.some((el) => el.getBoundingClientRect().top < lowest - 1);
        })
        .map((section) => section.className);
    });
    expect(above).toEqual([]);
  }
});

test("on a phone the call section is centred", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const off = await page.locator(".say-hi h2, .beats, .hi-scene").evaluateAll((els) =>
    els.map((el) => {
      const { left, right } = el.getBoundingClientRect();
      return Math.abs((left + right) / 2 - innerWidth / 2);
    }),
  );
  expect(Math.max(...off)).toBeLessThan(2);
  await expect(page.locator(".say-hi h2")).toHaveCSS("text-align", "center");
});

test("the video loads from YouTube only once play is pressed", async ({ page }) => {
  const errors = collectErrors(page);
  const asked: string[] = [];
  // Stands in for YouTube; the page's own security rules still decide if it may load.
  await page.route(/^https?:\/\/(?!localhost)/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<p>the video</p>" });
  });
  await page.goto("/", { waitUntil: "networkidle" });
  const play = page.getByRole("button", { name: "Play the video" });
  const id = await play.getAttribute("data-video");
  expect(id).toMatch(/^[\w-]{11}$/);
  expect(asked).toEqual([]);
  expect(await page.locator("iframe").count()).toBe(0);
  await play.click();
  await expect(page.frameLocator(".video-slot iframe").getByText("the video")).toBeVisible();
  expect(asked).toEqual([
    `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`,
  ]);
  // Resizing, as leaving full screen does, must not start the video over.
  await page.setViewportSize({ width: 1300, height: 700 });
  await page.waitForTimeout(600);
  expect(asked).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("Google's own badge links to the app on Google Play, unchanged", async ({ page, request }) => {
  test.skip(!ON_GOOGLE_PLAY, "The app is not on Google Play yet");
  await page.goto("/");
  const badges = page.getByRole("link", { name: "Get it on Google Play" });
  await expect(badges).toHaveCount(2);
  for (const badge of await badges.all()) {
    await expect(badge).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=app.brixdorf.beenawhile",
    );
    const img = badge.locator("img");
    const { width, height } = (await img.boundingBox())!;
    expect(width / height).toBeCloseTo(646 / 250, 1);
    // Google's own file, byte for byte.
    const file = await (await request.get((await img.getAttribute("src"))!)).body();
    expect(createHash("sha256").update(file).digest("hex")).toBe(
      "f72611e2df8e88204009fd896d05d5e8e83c77009c63943bbffa169559934849",
    );
  }
  await expect(page.locator("footer")).toContainText(
    "Android, Google Play and the Google Play logo are trademarks of Google LLC.",
  );
});

test("until the app is out, nothing links to Google Play", async ({ page }) => {
  test.skip(ON_GOOGLE_PLAY, "The app is on Google Play");
  await page.goto("/");
  await expect(page.getByText("Coming soon on Google Play")).toHaveCount(2);
  await expect(page.locator('a[href*="play.google.com"]')).toHaveCount(0);
});

test("a pen mark draws itself in once it is seen", async ({ page }) => {
  await page.goto("/");
  const mark = page.locator(".pen").last();
  const offset = () =>
    mark.locator("path").evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset));
  expect(await offset()).toBeGreaterThan(0);
  await mark.scrollIntoViewIfNeeded();
  await expect.poll(offset).toBe(0);
});

test("a pen mark on screen at load draws in and stays drawn", async ({ page }) => {
  await page.goto("/");
  const first = page.locator(".pen").first().locator("path");
  await expect
    .poll(() => first.evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset)))
    .toBe(0);
});

test("pen marks are already drawn with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const path = page.locator(".pen").last().locator("path");
  expect(await path.evaluate((p) => parseFloat(getComputedStyle(p).strokeDashoffset))).toBe(0);
});

test("with reduced motion nothing is pinned and every part ends up fully shown", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await scrollThrough(page);
  expect(await page.locator(".pin-spacer").count()).toBe(0);
  const parts = page.locator("main :is([data-rise], [data-lines], h2, .statement > span)");
  await expect
    .poll(() =>
      parts.evaluateAll((els) => els.filter((el) => getComputedStyle(el).opacity !== "1").length),
    )
    .toBe(0);
});

test("on a phone the hero shows at once, with nothing pinned", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const hero = page.locator(".hero-title");
  expect(await hero.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await scrollThrough(page);
  expect(await page.locator(".pin-spacer").count()).toBe(0);
});

test("on a large screen the headline arrives and the scenes pin", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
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
  await page.goto("/");
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe("rgb(26, 23, 24)");
  const shot = page.locator(".phone img").first();
  await shot.scrollIntoViewIfNeeded();
  await expect
    .poll(() => shot.evaluate((img: HTMLImageElement) => img.currentSrc))
    .toContain("-dark-");
});

test("the home page's share picture is a real 1280 by 640 PNG at a full address", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const address = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(address).toBe("https://beenawhile.romitraj.dev/social-preview.png");
  const picture = await request.get(new URL(address!).pathname);
  expect(picture.status()).toBe(200);
  expect(picture.headers()["content-type"]).toBe("image/png");
  const file = await picture.body();
  expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([1280, 640]);
  expect(file.length).toBeLessThan(1_000_000);
});
