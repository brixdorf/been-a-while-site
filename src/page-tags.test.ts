import { describe, expect, it } from "vite-plus/test";
import { expandPageTags } from "./page-tags.ts";

describe("expandPageTags", () => {
  it("turns an app screen into a picture in both modes, both formats and both widths", () => {
    const out = expandPageTags('<app-screen name="today-idle" alt="The Today screen" />');
    for (const mode of ["light", "dark"])
      for (const type of ["avif", "png"])
        for (const width of [300, 600])
          expect(out).toContain(`./src/images/today-idle-${mode}-${width}.${type} ${width}w`);
    expect(out).toContain('alt="The Today screen"');
    expect(out).not.toContain("app-screen");
  });

  it("keeps a description that has a question mark, an entity or a line break before it", () => {
    const out = expandPageTags('<app-screen\n  name="person"\n  alt="Who? it&#x27;s"\n/>');
    expect(out).toContain('alt="Who? it&#x27;s"');
  });

  it("turns a stat card into a picture at its own size", () => {
    const out = expandPageTags(
      '<stat-card class="stat stat-small" name="first" width="350" height="290" />',
    );
    expect(out).toContain('<picture class="stat stat-small">');
    expect(out).toContain("./src/images/stat-first-dark.avif");
    expect(out).toContain('width="350" height="290"');
  });

  it("puts the shared footer in place", () => {
    expect(expandPageTags("<site-footer />")).toContain('<footer class="site-footer">');
  });

  it("shows the Google Play badge or the coming soon text, by the switch", () => {
    const badge = expandPageTags("<play-store /><play-store />", true);
    expect(badge.match(/class="play-badge"/g)).toHaveLength(2);
    expect(badge).not.toContain("Coming soon");
    const soon = expandPageTags("<play-store /><play-store />", false);
    expect(soon.match(/Coming soon on Google Play/g)).toHaveLength(2);
    expect(soon).not.toContain("play.google.com");
  });

  it("stops the build when a picture is missing, and says which", () => {
    expect(() => expandPageTags('<app-screen name="today-idel" alt="" />')).toThrow(
      "today-idel-dark-300.avif",
    );
  });

  it("stops the build when a tag lacks something or has an unknown size", () => {
    expect(() => expandPageTags('<app-screen name="person" />')).toThrow("alt");
    expect(() => expandPageTags('<app-screen name="person" alt="" size="huge" />')).toThrow("huge");
  });

  it("stops the build when a tag is not closed the way it should be", () => {
    for (const tag of ['<app-screen name="person" alt="">', "<site-footer>", "<play-store>"])
      expect(() => expandPageTags(tag)).toThrow("/>");
  });
});
