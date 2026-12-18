import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

gsap.registerPlugin(ScrollTrigger, SplitText);

/* Pen marks ------------------------------------------------------------------------------ */

// Each pen mark draws itself in once, when its words are fully on screen.
// The stroke keeps its width however the mark is stretched, so its dash is in screen pixels:
// --length is the mark's length on screen, measured along the path.

function lengthOnScreen(path: SVGPathElement): number {
  const svg = path.ownerSVGElement!;
  const box = svg.viewBox.baseVal;
  const size = svg.getBoundingClientRect();
  const scaleX = size.width / box.width;
  const scaleY = size.height / box.height;
  const total = path.getTotalLength();
  let length = 0;
  let last = path.getPointAtLength(0);
  for (let i = 1; i <= 60; i++) {
    const point = path.getPointAtLength((total * i) / 60);
    length += Math.hypot((point.x - last.x) * scaleX, (point.y - last.y) * scaleY);
    last = point;
  }
  return Math.ceil(length);
}

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-drawn");
        observer.unobserve(entry.target);
      }
    }
  },
  { threshold: 1 },
);

for (const mark of document.querySelectorAll(".pen")) {
  const path = mark.querySelector("path")!;
  path.style.setProperty("--length", `${lengthOnScreen(path)}px`);
  observer.observe(mark);
}

/* Image rows ----------------------------------------------------------------------------- */

// The rows slide sideways past a clipped edge, so lazy loading alone would never fetch the
// screens waiting off to the side. Fetch a row's screens once the row comes near.
const rows = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const img of entry.target.querySelectorAll("img")) img.loading = "eager";
      rows.unobserve(entry.target);
    }
  },
  { rootMargin: "50% 0px" },
);
for (const row of document.querySelectorAll("[data-row]")) rows.observe(row);

/* Home page scenes ----------------------------------------------------------------------- */

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const $$ = (selector: string) => gsap.utils.toArray<HTMLElement>(selector);

if (document.querySelector(".hero")) {
  gsap.matchMedia().add(
    {
      large: "(min-width: 56rem) and (prefers-reduced-motion: no-preference)",
      small: "(max-width: 55.99rem) and (prefers-reduced-motion: no-preference)",
      calm: "(prefers-reduced-motion: reduce)",
    },
    (context) => {
      const { large, calm } = context.conditions!;

      // Reduced motion: things only fade in, nothing moves.
      if (calm) {
        for (const el of $$("[data-rise], [data-lines], .statement > span")) {
          gsap.from(el, {
            opacity: 0,
            duration: 0.6,
            scrollTrigger: { trigger: el, start: "top 90%" },
          });
        }
        return;
      }

      // Words with a pen mark are never split, so the mark stays round them all; they come in
      // as one piece after the rest.
      const pens = (el: HTMLElement) => gsap.utils.toArray<HTMLElement>(".pen", el);

      // Headings come in word by word, other blocks rise a little.
      for (const heading of $$("[data-lines]")) {
        const split = SplitText.create(heading, { type: "words", ignore: ".pen" });
        gsap.from([...split.words, ...pens(heading)], {
          yPercent: 70,
          opacity: 0,
          duration: 0.9,
          ease: "power3.out",
          stagger: 0.07,
          scrollTrigger: { trigger: heading, start: "top 85%" },
        });
      }
      for (const el of $$("[data-rise]").filter((el) => !el.closest(".hero"))) {
        gsap.from(el, {
          y: 40,
          opacity: 0,
          duration: 0.9,
          ease: "power3.out",
          scrollTrigger: { trigger: el, start: "top 88%" },
        });
      }

      // Big headlines roll in letter by letter.
      const rollIn = (el: HTMLElement) => [
        ...SplitText.create(el, { type: "words,chars", charsClass: "char", ignore: ".pen" }).chars,
        ...pens(el),
      ];

      // Hero: on large screens the headline rolls in on load, then the video slot grows as
      // you scroll and the words give way. Phones skip the intro so the page shows at once.
      if (large) {
        document.documentElement.classList.add("motion");
        gsap
          .timeline({ defaults: { ease: "expo.out" } })
          .from(rollIn($(".hero-a")), { yPercent: 100, opacity: 0, duration: 1.1, stagger: 0.03 })
          .from(
            rollIn($(".hero-b")),
            { yPercent: 100, opacity: 0, duration: 1.1, stagger: 0.03 },
            0.15,
          )
          .from(".hero .video-slot", { y: 80, scale: 0.85, opacity: 0, duration: 1.4 }, 0.3)
          .from(".hero-foot > *", { y: 30, opacity: 0, duration: 1, stagger: 0.1 }, 0.5);

        const slot = $(".hero .video-slot");
        gsap
          .timeline({
            scrollTrigger: {
              trigger: ".hero",
              start: "top top",
              end: "+=90%",
              pin: true,
              scrub: 1,
            },
          })
          .to(slot, {
            scale: () =>
              Math.min(
                (innerWidth * 0.92) / slot.offsetWidth,
                (innerHeight * 0.86) / slot.offsetHeight,
              ),
            ease: "none",
          })
          .to(".hero-a", { xPercent: -30, opacity: 0, ease: "none" }, 0)
          .to(".hero-b", { xPercent: 30, opacity: 0, ease: "none" }, 0)
          .to(".hero-foot", { y: 60, opacity: 0, ease: "none" }, 0);
      }

      // Rows of screens slide against each other while they pass.
      for (const row of $$("[data-row]")) {
        const left = row.dataset.row === "left";
        gsap.fromTo(
          row,
          { xPercent: left ? 0 : -25 },
          {
            xPercent: left ? -25 : 0,
            ease: "none",
            scrollTrigger: {
              trigger: row.closest("section"),
              start: "top bottom",
              end: "bottom top",
              scrub: 1,
            },
          },
        );
      }

      // Pick: the ring spins and lights each person in turn, then settles on one.
      const avatars = $$(".ring .avatar");
      const light = (index: number) =>
        avatars.forEach((avatar, i) => avatar.classList.toggle("is-on", i === index));
      gsap.to(".ring", {
        "--spin": "300deg",
        ease: "none",
        scrollTrigger: {
          trigger: large ? ".pick" : ".ring",
          start: large ? "top top" : "top 80%",
          end: large ? "+=150%" : "bottom 20%",
          pin: large,
          scrub: 1,
          onUpdate: (self) =>
            light(Math.min(avatars.length - 1, Math.floor(self.progress * avatars.length))),
        },
      });

      // Reminders: the heading slides across the screen on one line.
      const title = $(".reminders-title");
      title.classList.add("is-sliding");
      const travel = () => title.scrollWidth - innerWidth * 0.35;
      gsap.fromTo(
        title,
        { x: () => innerWidth * 0.5 },
        {
          x: () => -travel(),
          ease: "none",
          scrollTrigger: {
            trigger: ".reminders-track",
            start: large ? "top 20%" : "top bottom",
            end: large ? () => `+=${travel()}` : "bottom top",
            pin: large,
            scrub: 1,
            invalidateOnRefresh: true,
          },
        },
      );

      // Say hi: the phone stays while each sentence takes its turn.
      const beats = $$(".beat");
      ScrollTrigger.create({
        trigger: large ? ".say-hi" : ".beats",
        start: large ? "top top" : "top 70%",
        end: large ? "+=100%" : "bottom 30%",
        pin: large,
        onUpdate: (self) => {
          const turn = self.progress < 0.5 ? 0 : 1;
          beats.forEach((beat, i) =>
            beat.classList.toggle("is-dim", self.progress < 0.95 && i !== turn),
          );
        },
        onLeave: () => beats.forEach((beat) => beat.classList.remove("is-dim")),
      });

      // Stats: the two halves of the statement come in from either side.
      gsap.from(".statement-a", {
        xPercent: -20,
        opacity: 0,
        ease: "none",
        scrollTrigger: { trigger: ".statement", start: "top 95%", end: "top 45%", scrub: 1 },
      });
      gsap.from(".statement-b", {
        xPercent: 20,
        opacity: 0,
        ease: "none",
        scrollTrigger: { trigger: ".statement", start: "top 85%", end: "top 35%", scrub: 1 },
      });

      // Private: the mint card opens out to the full width.
      gsap.fromTo(
        ".private-panel",
        { clipPath: "inset(6% 5% round 2rem)" },
        {
          clipPath: "inset(0% 0% round 0rem)",
          ease: "none",
          scrollTrigger: { trigger: ".private", start: "top bottom", end: "top 25%", scrub: 1 },
        },
      );

      // Phones and drawings drift a little slower than the page.
      for (const el of $$(
        ".reminders-shots .phone, .private-shots .phone, .stats-drawing, .closing-drawing",
      )) {
        gsap.fromTo(
          el,
          { y: 60 },
          {
            y: -60,
            ease: "none",
            scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: 1 },
          },
        );
      }

      // Closing: the call rolls in letter by letter.
      gsap.from(rollIn($(".closing-title")), {
        yPercent: 80,
        opacity: 0,
        duration: 0.9,
        ease: "expo.out",
        stagger: 0.02,
        scrollTrigger: { trigger: ".closing-title", start: "top 80%" },
      });

      // Footer: the name rises into view at the very end.
      gsap.from(".wordmark", {
        yPercent: 60,
        ease: "none",
        scrollTrigger: {
          trigger: ".site-footer",
          start: "top bottom",
          end: "bottom bottom",
          scrub: 1,
        },
      });
    },
  );

  // Layout changes once the fonts arrive; measure again then.
  void document.fonts.ready.then(() => ScrollTrigger.refresh());
}
