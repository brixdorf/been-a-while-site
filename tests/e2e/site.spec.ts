import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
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
      await page.setViewportSize({ width: 1440, height: 900 });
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

    test("on a laptop, hovering or tapping a reminder choice pops up its screen", async ({
      page,
      hasTouch,
    }) => {
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      // Wait at the end of the scene, where nothing moves any more.
      await scrollThrough(page);
      await page.evaluate(() => {
        const scene = document.querySelector(".reminders")!;
        const spacer = scene.closest<HTMLElement>(".pin-spacer") ?? (scene as HTMLElement);
        scrollTo(0, spacer.offsetTop + spacer.offsetHeight - innerHeight);
      });
      // The choices glide in once the heading has gone.
      await expect(page.locator(".duo")).toHaveCSS("opacity", "1");
      await expect
        .poll(() => page.locator(".duo").evaluate((el) => el.getAnimations().length))
        .toBe(0);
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
            return phone.left >= words.right
              ? "right"
              : phone.right <= words.left
                ? "left"
                : "over";
          });
        await expect.poll(place).toBe(name === "Surprise me" ? "right" : "left");
        if (hasTouch) await word.tap();
        else await page.mouse.move(0, 0);
        await expect(shot).toBeHidden();
      }
    });

    test("on a laptop a reminder screen is always a whole, slim phone, in any window and while scrolling on", async ({
      page,
    }) => {
      for (const [width, height, reducedMotion] of [
        [1920, 917, "no-preference"],
        [1536, 730, "no-preference"],
        [1280, 560, "no-preference"],
        [1920, 1080, "no-preference"],
        [1536, 730, "reduce"],
      ] as const) {
        await page.emulateMedia({ reducedMotion });
        await page.setViewportSize({ width, height });
        await page.goto(path);
        await scrollThrough(page);
        await page.evaluate(() => {
          const scene = document.querySelector(".reminders")!;
          const spacer = scene.closest<HTMLElement>(".pin-spacer") ?? (scene as HTMLElement);
          scrollTo(0, spacer.offsetTop + spacer.offsetHeight - innerHeight);
        });
        // A click on words still gliding in would make Playwright scroll the page to retry.
        await expect(page.locator(".duo")).toHaveCSS("opacity", "1");
        await expect
          .poll(() => page.locator(".duo").evaluate((el) => el.getAnimations().length))
          .toBe(0);
        for (const name of ["Surprise me", "I choose"]) {
          await page.getByRole("button", { name }).click();
          const phone = page.locator(".pop-shot.is-open");
          await expect
            .poll(() => phone.evaluate((el) => el.getAnimations().length === 0))
            .toBe(true);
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
      }
    });

    test("on a phone both reminder screens show, and the chosen one comes in front", async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      const front = () =>
        page
          .locator(".pop-shot")
          .evaluateAll((els) => els.map((el) => getComputedStyle(el).zIndex === "1"));
      const choices = page.locator(".pop-word");
      await expect.poll(front).toEqual([true, false]);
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
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1536, height: 730 });
      await page.goto(path);
      await page.evaluate(async () => {
        await document.fonts.ready;
        const both: number[] = [];
        Object.assign(window, { both });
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
      const goTo = (part: number) =>
        page.evaluate((part) => {
          const spacer = document.querySelector(".reminders")!.parentElement!;
          scrollTo(0, spacer.offsetTop + (spacer.offsetHeight - innerHeight) * part);
        }, part);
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
      const both = await page.evaluate(() => (window as unknown as { both: number[] }).both);
      expect(Math.max(...both)).toBe(0);
    });

    test("tabbing to a reminder choice brings the choices into view", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName === "webkit", "Safari's Tab key skips buttons by default");
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(path);
      const word = page.getByRole("button", { name: "Surprise me" });
      await page.locator(".play-badge").first().focus();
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
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.setViewportSize({ width, height });
        // How much of the handwriting was left whenever the words after it could be seen.
        await page.addInitScript(() => {
          const left: number[] = [];
          Object.assign(window, { left });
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
        await page.goto(path);
        await expect(page.locator(".hero .pen")).toHaveClass(/is-drawn/);
        const left = await page.evaluate(() => (window as unknown as { left: number[] }).left);
        expect(Math.max(...left)).toBeLessThan(0.15);
      });
    }

    test("on a phone each heading waits until it is properly in view", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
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
      await page.goto(path);
      const lit = () =>
        page
          .locator(".beat")
          .evaluateAll((els) => els.map((el) => el.classList.contains("is-on")).join());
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
        await page.goto(path);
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
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      const lit = () =>
        page
          .locator(".beat")
          .evaluateAll((els) => els.map((el) => el.classList.contains("is-on")).join());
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
        await page.goto(path);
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
      await page.goto(path);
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
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const errors = collectErrors(page);
      const asked: string[] = [];
      // Stands in for YouTube; the page's own security rules still decide if it may load.
      await page.route(/^https?:\/\/(?!localhost)/, (route) => {
        asked.push(route.request().url());
        return route.fulfill({ contentType: "text/html", body: "<p>the video</p>" });
      });
      await page.goto(path, { waitUntil: "networkidle" });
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

    test("Google's own badge links to the app on Google Play, unchanged", async ({
      page,
      request,
    }) => {
      await page.goto(path);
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
      expect(await page.locator("body").innerText()).not.toContain("Coming soon");
      await expect(page.locator("footer")).toContainText(
        "Android, Google Play and the Google Play logo are trademarks of Google LLC.",
      );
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

test("the privacy policy answers at /privacy with no redirect", async ({ page }) => {
  const response = await page.goto("/privacy");
  expect(response?.status()).toBe(200);
  expect(response?.request().redirectedFrom()).toBeNull();
  expect(new URL(page.url()).pathname).toBe("/privacy");
  await expect(page.locator("h1")).toHaveText("Privacy Policy");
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
  await expect(footer.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
    "href",
    "/privacy",
  );
  await expect(footer.getByRole("link", { name: "Source code on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/brixdorf/been-a-while",
  );
});

test("every link to romitraj.dev says it came from this site", async ({ page }) => {
  for (const path of ["/", "/privacy", "/no-such-page"]) {
    await page.goto(path);
    const links = page.locator('a[href*="//romitraj.dev"]');
    await expect(links).toHaveText(["romitraj.dev"]);
    await expect(links).toHaveAttribute(
      "href",
      "https://romitraj.dev/?utm_source=beenawhile&utm_medium=referral",
    );
  }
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
    expect(policy).toContain("frame-src https://www.youtube-nocookie.com;");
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

test("the privacy policy has all its sections, in order", async ({ page }) => {
  await page.goto("/privacy");
  expect(await page.locator("h2").allInnerTexts()).toEqual([
    "In short",
    "On your phone",
    "Usage counts",
    "Feedback",
    "This website",
    "Servers",
    "Deleting data",
    "Contact",
  ]);
});

test("the privacy policy reads in about a minute and never says I, me, my or we", async ({
  page,
}) => {
  await page.goto("/privacy");
  const text = await page.locator("main").innerText();
  // Adults read about 240 words a minute.
  expect(text.trim().split(/\s+/).length).toBeLessThan(300);
  expect(text).not.toMatch(/\b(I|I'm|me|my|we|our|us)\b/i);
  for (const fact of [
    "Romit Raj Sahu",
    "hi@romitraj.dev",
    "Google backup",
    "You can turn them off in the app's settings.",
    "It is delivered through an email service.",
    "A network provider",
    "Usage counts are deleted automatically over time.",
    "To have feedback deleted, send an email to the address below.",
    "sets no cookies",
    "YouTube (Google)",
  ])
    expect(text).toContain(fact);
  // Short paragraphs; only "In short" is a list.
  await expect(page.locator(".in-short li")).toHaveCount(3);
  await expect(page.locator("main li")).toHaveCount(3);
  for (const paragraph of await page.locator("main p:not(.updated)").allInnerTexts())
    expect(paragraph.match(/[.!?](\s|$)/g)!.length).toBeLessThanOrEqual(3);
});

test("every page writes Privacy Policy with two capitals", async ({ request }) => {
  for (const path of ["/", "/privacy", "/no-such-page"]) {
    const html = await (await request.get(path)).text();
    expect(html).toContain("Privacy Policy");
    expect(html).not.toMatch(/privacy policy|Privacy policy/);
  }
});

test("on a phone the header stays clear of the privacy policy's title", async ({ page }) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/privacy");
    const header = (await page.locator(".site-header").boundingBox())!;
    const title = (await page.locator("h1").boundingBox())!;
    expect(title.y).toBeGreaterThanOrEqual(header.y + header.height);
  }
});

test("the web server never logs who visits", async () => {
  const port = 4180 + test.info().parallelIndex;
  const caddy = spawn(".tools/caddy", ["run", "--config", "Caddyfile"], {
    env: { ...process.env, SITE_ROOT: "dist", PORT: String(port) },
  });
  let log = "";
  caddy.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const stopped = new Promise((done) => caddy.on("exit", done));
  const visit = (path: string) =>
    fetch(`http://localhost:${port}${path}`, {
      headers: { "X-Forwarded-For": "203.0.113.7", "User-Agent": "a-visitor" },
    }).then(
      (answer) => answer.status,
      () => 0,
    );
  await expect.poll(() => visit("/")).toBe(200);
  expect(await visit("/privacy")).toBe(200);
  expect(await visit("/no-such-page")).toBe(404);
  caddy.kill();
  await stopped;
  expect(log).toContain("serving initial configuration");
  expect(log).not.toMatch(/remote_ip|client_ip|203\.0\.113\.7|a-visitor/);
});
