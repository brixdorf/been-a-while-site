/*! Smooth scrolling by Lenis, MIT License, Copyright (c) darkroom.engineering */
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger, SplitText);

/* Pen marks ------------------------------------------------------------------------------ */

// Each pen mark draws itself in once, when its words are fully on screen.
// The stroke keeps its width however the mark is stretched, so its dash is in screen pixels:
// --length is the mark's length on screen, measured along the path.

// There are only two shapes, so the points along each are found once: finding them is slow,
// and every mark is measured in the first frame of the intro.
const pointsAlong = new Map<string, DOMPoint[]>();

function lengthOnScreen(path: SVGPathElement): number {
  const svg = path.ownerSVGElement!;
  const box = svg.viewBox.baseVal;
  const size = svg.getBoundingClientRect();
  const scaleX = size.width / box.width;
  const scaleY = size.height / box.height;
  const shape = path.getAttribute("d")!;
  let points = pointsAlong.get(shape);
  if (!points) {
    const total = path.getTotalLength();
    points = Array.from({ length: 61 }, (_, i) => path.getPointAtLength((total * i) / 60));
    pointsAlong.set(shape, points);
  }
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(
      (points[i]!.x - points[i - 1]!.x) * scaleX,
      (points[i]!.y - points[i - 1]!.y) * scaleY,
    );
  }
  return Math.ceil(length);
}

// Measured again whenever a mark changes size, as when the fonts arrive or the window resizes.
const sizes = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const path = target.querySelector("path")!;
    path.style.setProperty("--length", `${lengthOnScreen(path)}px`);
  }
});

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-drawn");
        observer.unobserve(entry.target);
      }
    }
  },
  // On phones not until they are well up the screen, like everything else there.
  { threshold: 1, rootMargin: matchMedia("(max-width: 55.99rem)").matches ? "0% 0% -25%" : "0%" },
);

for (const mark of document.querySelectorAll(".pen")) {
  sizes.observe(mark);
  // The hero's and the statement's marks wait for their scenes below.
  if (!mark.closest(".hero, .statement")) observer.observe(mark);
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

/* Video ---------------------------------------------------------------------------------- */

// Nothing comes from YouTube until play is pressed; then its player takes the cover's place.
const play = document.querySelector<HTMLButtonElement>(".video-play")!;
play.addEventListener("click", () => {
  const player = document.createElement("iframe");
  player.src = `https://www.youtube-nocookie.com/embed/${play.dataset.video}?autoplay=1&playsinline=1&rel=0`;
  player.title = "Video";
  player.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
  play.replaceWith(player);
  player.focus();
});

/* Reminder screens ----------------------------------------------------------------------- */

// Each sentence's first words bring out its screen. With room beside the words, a screen pops up
// while they are hovered, focused or tapped. Otherwise both screens show, and it comes in front.
const beside = matchMedia("(min-width: 75rem)");
const shots = document.querySelector(".pop-shots")!;
const words = [...document.querySelectorAll<HTMLButtonElement>(".pop-word")];
const shotOf = (word: Element) => document.getElementById(word.getAttribute("aria-controls")!)!;
const isOpen = (word: Element) => shotOf(word).classList.contains("is-open");
const open = (chosen?: Element) => {
  for (const word of words) {
    shotOf(word).classList.toggle("is-open", word === chosen);
    word.setAttribute("aria-expanded", String(word === chosen));
  }
};
const close = () => {
  if (beside.matches) open();
};
const settle = () => open(beside.matches ? undefined : words[0]);
settle();
beside.addEventListener("change", settle);
shots.addEventListener("animationend", () => shots.classList.remove("is-shuffling"));

for (const word of words) {
  const line = word.closest(".pop-line")!;
  let byTouch = false;
  word.addEventListener("pointerenter", (event) => {
    if (beside.matches && event.pointerType === "mouse") open(word);
  });
  line.addEventListener("pointerleave", (event) => {
    if ((event as PointerEvent).pointerType === "mouse") close();
  });
  word.addEventListener("pointerdown", (event) => {
    byTouch = event.pointerType !== "mouse";
  });
  word.addEventListener("click", (event) => {
    if (!beside.matches) {
      if (!isOpen(word)) shots.classList.add("is-shuffling");
      open(word);
      return;
    }
    // A mouse click keeps open what hovering opened; a tap or the keyboard turns it on and off.
    if ((event.detail > 0 && !byTouch) || !isOpen(word)) open(word);
    else close();
  });
  word.addEventListener("blur", close);
}
document.addEventListener("pointerdown", (event) => {
  if (!(event.target as Element).closest(".pop-line")) close();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") close();
});

/* Home page scenes ----------------------------------------------------------------------- */

const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const $$ = (selector: string) => gsap.utils.toArray<HTMLElement>(selector);

if (document.querySelector(".hero")) {
  // A pinned section is wrapped, and unwrapped again on every resize, which would start a playing
  // video over. With a wrapper of its own from the start, the hero is never moved.
  const heroWrapper = document.createElement("div");
  $(".hero").before(heroWrapper);
  heroWrapper.append($(".hero"));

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

      document.documentElement.classList.add("motion");

      // The mouse wheel glides instead of jumping a notch at a time. The scenes are updated in
      // the same frame as the scroll, so pinned ones hold still. Touch scrolls natively.
      const lenis = new Lenis();
      const glide = (seconds: number) => lenis.raf(seconds * 1000);
      lenis.on("scroll", () => ScrollTrigger.update());
      gsap.ticker.add(glide);

      // Where on the screen something's top is when its animation starts. A phone shows little at
      // once, so there it waits until its section is properly in view. Clamped, so what sits at
      // the very end of the page still gets there.
      const topAt = (onLarge: number, onPhone: number) =>
        `clamp(top ${large ? onLarge : onPhone}%)`;

      const draw = (selector: string) => $(selector).classList.add("is-drawn");

      // Words with a pen mark are never split, so the mark stays round them all; they come in
      // as one piece after the rest.
      const pens = (el: HTMLElement) => gsap.utils.toArray<HTMLElement>(".pen", el);

      // Headings come in word by word, other blocks rise a little.
      for (const heading of $$(large ? "[data-lines]" : "[data-lines], .reminders-title")) {
        const split = SplitText.create(heading, { type: "words", ignore: ".pen" });
        gsap.from([...split.words, ...pens(heading)], {
          yPercent: 70,
          opacity: 0,
          duration: 0.7,
          ease: "power3.out",
          stagger: 0.05,
          scrollTrigger: { trigger: heading, start: topAt(85, 70) },
        });
      }
      for (const el of $$("[data-rise]").filter(
        (el) => !el.closest(large ? ".hero, .duo" : ".hero"),
      )) {
        gsap.from(el, {
          y: 40,
          opacity: 0,
          duration: 0.7,
          ease: "power3.out",
          scrollTrigger: { trigger: el, start: topAt(88, 75) },
        });
      }

      // Big headlines roll in letter by letter.
      const rollIn = (el: HTMLElement) => [
        ...SplitText.create(el, { type: "words,chars", charsClass: "char", ignore: ".pen, .write" })
          .chars,
        ...pens(el),
      ];

      // Hero: "been a while" writes itself in, "since you made that call." follows at once and is
      // circled. On large screens the rest rolls in on load too, then the video slot grows as you
      // scroll and the words give way. Phones show the rest straight away.
      // The intro is started at the end, once everything is set up.
      const intro = gsap.timeline({ paused: true, defaults: { ease: "expo.out" } });
      const letters = { yPercent: 100, opacity: 0, duration: 0.8, stagger: 0.015 };
      const writing = large ? 0.4 : 0.1;
      intro
        .call(draw, [".hero .write"], writing)
        .from(rollIn($(".hero-b")), letters, writing + 1.4)
        .call(draw, [".hero .pen"], writing + 1.9);
      if (large) {
        intro
          .from(rollIn($(".hero-a")), letters, 0)
          .from(".hero .video-slot", { y: 80, scale: 0.85, opacity: 0, duration: 1 }, 0.2)
          .from(".hero-foot > *", { y: 30, opacity: 0, duration: 0.7, stagger: 0.08 }, 0.35);

        const slot = $(".hero .video-slot");
        gsap
          .timeline({
            scrollTrigger: {
              trigger: ".hero",
              start: "top top",
              end: "+=60%",
              pin: true,
              pinSpacer: heroWrapper,
              scrub: true,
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

      // Phones: the outer two of the three screens fan out from behind the middle one.
      if (!large) {
        gsap.from(".rows .phone:is(:nth-child(1), :nth-child(3))", {
          x: 0,
          y: 0,
          rotation: 0,
          duration: 1,
          ease: "power3.out",
          clearProps: "transform",
          scrollTrigger: { trigger: ".rows", start: topAt(0, 55) },
        });
      }

      // Rows slide against each other while they pass, never so far that an end comes into view.
      // Browsers with scroll timelines run the slide themselves (style.css); the rest get it here.
      const native = CSS.supports("(animation-timeline: view()) and (animation-range: entry)");
      for (const row of native ? [] : $$(large ? "[data-row]" : ".stats-row [data-row]")) {
        const left = row.dataset.row === "left";
        // The tilted rows need a little spare at each end.
        const spare = row.closest(".rows") ? 64 : 0;
        const travel = () =>
          Math.min(row.offsetWidth - row.parentElement!.clientWidth - 2 * spare, innerWidth * 0.4);
        const near = () => -spare;
        const far = () => -spare - travel();
        gsap.fromTo(
          row,
          { x: left ? near : far },
          {
            x: left ? far : near,
            ease: "none",
            scrollTrigger: {
              trigger: row.parentElement,
              start: "top bottom",
              end: "bottom top",
              scrub: true,
              invalidateOnRefresh: true,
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
          start: large ? "center center" : "top 60%",
          end: large ? "+=90%" : "bottom 15%",
          pin: large,
          scrub: true,
          onUpdate: (self) =>
            light(Math.min(avatars.length - 1, Math.floor(self.progress * avatars.length))),
        },
      });

      // Reminders: on large screens the scene holds still while the heading slides across the
      // screen on one line, alone. Once its circle is drawn, it makes way for the two choices.
      if (large) {
        const scene = $(".reminders");
        const title = $(".reminders-title");
        const pen = $(".reminders .pen");
        title.classList.add("is-sliding");
        // It comes to rest with "your way" in the middle.
        const rest = () => innerWidth / 2 - pen.offsetLeft - pen.offsetWidth / 2;
        const slide = () => innerWidth / 2 - rest();
        gsap.fromTo(
          title,
          { x: () => innerWidth / 2 },
          {
            x: rest,
            ease: "none",
            scrollTrigger: {
              trigger: scene,
              start: "top top",
              end: () => `+=${slide()}`,
              scrub: true,
              invalidateOnRefresh: true,
              // A fast scroll can carry the circle past before it was ever fully on screen.
              onLeave: () => draw(".reminders .pen"),
            },
          },
        );
        let circled = false;
        const change = () =>
          scene.classList.toggle(
            "shows-choices",
            circled && hold.scroll() > hold.start + slide() + innerHeight * 0.2,
          );
        const hold = ScrollTrigger.create({
          trigger: scene,
          start: "top top",
          end: () => `+=${slide() + innerHeight}`,
          pin: true,
          onUpdate: change,
        });
        pen.addEventListener("transitionend", () => {
          circled = true;
          change();
        });
        // The Tab key can reach the choices while they still wait out of sight: go to them.
        $(".duo").addEventListener("focusin", () => {
          if (scene.classList.contains("shows-choices")) return;
          circled = true;
          requestAnimationFrame(() => lenis.scrollTo(hold.end, { immediate: true }));
        });
      }

      // Say hi: a finger taps Call, a line runs out to the person and a "hi" pops up beside
      // them. Then the finger taps Undo and it all goes back. Each step lights up in turn.
      const beats = $$(".beat");
      const beat = (turn: number) =>
        beats.forEach((el, i) => el.classList.toggle("is-on", i === turn));
      gsap.set(".hi-line path", { strokeDasharray: "1 1.1" });
      const press = () =>
        gsap
          .timeline()
          .to(".hi-finger", { scale: 0.65, duration: 0.2 })
          .fromTo(
            ".hi-press",
            { scale: 1, opacity: 0.6 },
            { scale: 3.2, opacity: 0, duration: 0.6, immediateRender: false },
            "<0.15",
          )
          .to(".hi-finger", { scale: 1, duration: 0.25 }, "<0.05");
      const hi = gsap
        .timeline({
          paused: true,
          defaults: { ease: "power1.inOut" },
          onUpdate: () => beat(hi.time() === 0 ? -1 : hi.time() <= hi.labels["called"]! ? 0 : 1),
        })
        .fromTo(
          ".hi-tap",
          { y: 120, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.45, ease: "power2.out" },
        )
        .add(press())
        .fromTo(
          ".hi-line path",
          { strokeDashoffset: 1.05 },
          // GSAP would round the offset to whole numbers, and the line would pop in.
          { strokeDashoffset: 0, duration: 1.1, ease: "sine.inOut", autoRound: false },
          "-=0.55",
        )
        .from(".hi-avatar", { scale: 0, duration: 0.45, ease: "back.out(1.6)" }, "-=0.3")
        .fromTo(
          ".hi-ring",
          { scale: 1, opacity: 0.8 },
          { scale: 2, opacity: 0, duration: 0.9, stagger: 0.25, immediateRender: false },
          "-=0.25",
        )
        .from(".hi-bubble", { scale: 0, duration: 0.5, ease: "back.out(1.8)" }, "<")
        .from(".hi-toast", { y: 30, opacity: 0, duration: 0.45, ease: "power2.out" }, "<0.2")
        .addLabel("called", "-=0.25")
        .to(".hi-tap", { left: "83%", top: "84.5%", duration: 0.6 }, "called")
        .add(press())
        .to(".hi-toast", { y: 30, opacity: 0, duration: 0.4 }, "-=0.2")
        .to(".hi-bubble", { scale: 0, duration: 0.35 }, "<")
        .to(".hi-avatar", { scale: 0, duration: 0.35 }, "<0.2")
        .to(
          ".hi-line path",
          { strokeDashoffset: 1.05, duration: 0.8, ease: "sine.inOut", autoRound: false },
          "<0.1",
        )
        .to(".hi-tap", { opacity: 0, duration: 0.3 })
        .addLabel("undone");
      const play = (to: number | string, onComplete?: () => void) =>
        hi.tweenTo(to, { overwrite: true, onComplete });
      if (large) {
        // The scroll only says which half plays; each plays at its own pace, so it always glides.
        ScrollTrigger.create({
          trigger: ".hi-scene",
          start: "top 45%",
          onEnter: () => play("called"),
          onLeaveBack: () => play(0),
        });
        let turn = 0;
        ScrollTrigger.create({
          trigger: ".say-hi",
          start: "center center",
          end: "+=150%",
          pin: true,
          onUpdate: (self) => {
            const now = self.progress < 0.5 ? 0 : 1;
            if (now !== turn) play(now ? "undone" : "called");
            turn = now;
          },
        });
      } else {
        // Phones: once the phone is in view under the words, both halves play, with a pause
        // between them to read.
        const undo = gsap.delayedCall(1.5, () => play("undone")).pause();
        ScrollTrigger.create({
          trigger: ".hi-scene",
          start: "bottom 92%",
          onEnter: () => play("called", () => undo.restart(true)),
          onLeaveBack: () => {
            undo.pause();
            play(0);
          },
        });
      }

      // Stats: the two halves of the statement come in from either side.
      gsap.from(".statement-a", {
        xPercent: -20,
        opacity: 0,
        ease: "none",
        scrollTrigger: {
          trigger: ".statement",
          start: large ? "top 95%" : "top 85%",
          end: "top 45%",
          scrub: true,
        },
      });
      gsap.from(".statement-b", {
        xPercent: 20,
        opacity: 0,
        ease: "none",
        scrollTrigger: { trigger: ".statement", start: "top 85%", end: "top 35%", scrub: true },
        onComplete: draw,
        onCompleteParams: [".statement .pen"],
      });

      // Private: the mint card opens out to the full width. Only its background grows, by
      // transform: Firefox redraws a changing clip-path on the processor every frame.
      gsap.fromTo(
        ".private-card",
        { scaleX: 0.88, scaleY: 0.88 },
        {
          scaleX: 1,
          scaleY: 1,
          ease: "none",
          scrollTrigger: { trigger: ".private", start: "top bottom", end: "top 25%", scrub: true },
        },
      );

      // Phones and drawings drift a little slower than the page.
      for (const el of $$(".private-shots .phone, .stats-drawing, .closing-drawing")) {
        gsap.fromTo(
          el,
          { y: 60 },
          {
            y: -60,
            ease: "none",
            scrollTrigger: { trigger: el, start: "top bottom", end: "bottom top", scrub: true },
          },
        );
      }

      // Closing: the call rolls in letter by letter.
      gsap.from(rollIn($(".closing-title")), {
        yPercent: 80,
        opacity: 0,
        duration: 0.7,
        ease: "expo.out",
        stagger: 0.015,
        scrollTrigger: { trigger: ".closing-title", start: topAt(80, 70) },
      });

      // The note is signed as you reach it.
      ScrollTrigger.create({
        trigger: ".signature",
        start: topAt(85, 80),
        once: true,
        onEnter: () => draw(".signature .write"),
      });

      // Footer: the name rises into view at the very end.
      gsap.from(".wordmark", {
        yPercent: 60,
        ease: "none",
        scrollTrigger: {
          trigger: ".site-footer",
          start: "top bottom",
          end: "bottom bottom",
          scrub: true,
        },
      });

      // Setting all this up, and the fonts arriving, each hold up a few frames. The intro starts
      // after them, so none of its first frames are skipped.
      void document.fonts.ready.then(() =>
        requestAnimationFrame(() => requestAnimationFrame(() => intro.play())),
      );

      return () => {
        document.documentElement.classList.remove("motion");
        gsap.ticker.remove(glide);
        lenis.destroy();
      };
    },
  );

  // Layout changes once the fonts arrive; measure again then.
  void document.fonts.ready.then(() => ScrollTrigger.refresh());
}
