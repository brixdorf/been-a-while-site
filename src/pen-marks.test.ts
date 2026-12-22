import { describe, expect, it } from "vite-plus/test";
import * as fc from "fast-check";
import { penMarks } from "./pen-marks.ts";

const visibleText = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]+>/g, "")
    .replaceAll("\u00A0", " ");

describe("penMarks", () => {
  it("circles a short phrase and keeps it on one line", () => {
    const out = penMarks("Let the app ~pick~");
    expect(out).toContain('<span class="pen pen-circle">pick<svg');
    expect(penMarks("~your way~")).toContain("your\u00A0way<svg");
  });

  it("underlines a longer phrase", () => {
    expect(penMarks("It is time to ~make the call today.~")).toContain(
      '<span class="pen pen-underline">make the call today.<svg',
    );
  });

  it("hides the drawing from screen readers", () => {
    expect(penMarks("~hi~")).toContain('aria-hidden="true"');
  });

  it("marks every phrase on a line", () => {
    const out = penMarks("~one~ and ~two~");
    expect(out.match(/class="pen /g)).toHaveLength(2);
  });

  it("leaves a lone tilde alone", () => {
    expect(penMarks("about ~5 minutes")).toBe("about ~5 minutes");
  });

  it("never changes the words a reader sees", async () => {
    const word = fc.stringMatching(/^[A-Za-z.,'?]{1,8}$/);
    const phrase = fc.array(word, { minLength: 1, maxLength: 4 }).map((w) => w.join(" "));
    const part = fc.oneof(
      phrase,
      phrase.map((p) => ({ marked: p })),
    );
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 6 }), (parts) => {
        const source = parts.map((p) => (typeof p === "string" ? p : `~${p.marked}~`)).join(" ");
        const plain = parts.map((p) => (typeof p === "string" ? p : p.marked)).join(" ");
        expect(visibleText(penMarks(source))).toBe(plain);
      }),
    );
  });
});
