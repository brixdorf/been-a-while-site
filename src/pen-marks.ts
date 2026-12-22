// Turns ~words~ in the page text into a pen mark that draws itself in, like in the app.
// Short phrases get the app's pen circle, longer ones the spec's pen underline.

const CIRCLE =
  '<svg class="pen-mark" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path pathLength="1" d="M60 4 C 98 2, 118 12, 116 22 C 113 34, 80 38, 52 37 C 22 36, 3 30, 5 19 C 7 9, 28 4, 56 5"/></svg>';

const UNDERLINE =
  '<svg class="pen-mark" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path pathLength="1" d="M2 6 C 30 2, 60 9, 98 4"/></svg>';

/** Phrases up to this many characters get a circle; longer ones an underline. */
const CIRCLE_MAX_LENGTH = 15;

export function penMarks(html: string): string {
  return html.replace(/~([^~<>\n]+)~/g, (_, phrase: string) =>
    phrase.length <= CIRCLE_MAX_LENGTH
      ? `<span class="pen pen-circle">${phrase.replaceAll(" ", "\u00A0")}${CIRCLE}</span>`
      : `<span class="pen pen-underline">${phrase}${UNDERLINE}</span>`,
  );
}
