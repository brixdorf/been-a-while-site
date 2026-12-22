import { spawn } from "node:child_process";
import { expect, test } from "@playwright/test";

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
