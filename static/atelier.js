/* NeuroChessAI atelier: optional editorial motion, independent of game state. */
(() => {
  "use strict";

  const hero = document.querySelector(".studio-hero");
  if (!hero) return;
  const root = document.documentElement;
  const main = document.querySelector("main") || document.body;
  const toggle = document.querySelector("[data-motion-toggle]");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const storageKey = "neurochess.decorative-motion.v1";
  const gsap = window.gsap;
  const ScrollTrigger = window.ScrollTrigger;
  const SplitText = window.SplitText;
  const scopes = new Set();
  // Page-lifetime memory survives responsive matchMedia teardown, including
  // temporary viewport changes made by capture/print tools. Read content stays read.
  const revealed = new WeakSet();
  const $ = (selector, scope = main) => scope.querySelector(selector);
  const $$ = (selector, scope = main) => [...scope.querySelectorAll(selector)];
  let requested = true;
  let explicitReducedConsent = false;
  let enabled = false;
  let pending = false;
  let media = null;
  let revision = 0;
  let keyboard = false;
  let hasEntered = false;

  try {
    requested = localStorage.getItem(storageKey) !== "off";
  } catch (_) {
    // A blocked local store does not prevent the switch from working.
  }

  function announce() {
    root.classList.toggle("atelier-motion-on", enabled);
    root.dataset.decorativeMotion = enabled ? "on" : "off";
    if (toggle) {
      toggle.hidden = false;
      toggle.setAttribute("aria-pressed", String(enabled));
      toggle.setAttribute("aria-label", enabled ? "Выключить декоративную анимацию" : "Включить декоративную анимацию");
      toggle.title = enabled ? "Выключить декоративную анимацию" : "Включить декоративную анимацию";
      const label = toggle.querySelector("[data-motion-label], .motion-label");
      if (label) label.textContent = enabled ? "Эффекты: вкл." : "Эффекты: выкл.";
    }
    document.dispatchEvent(new CustomEvent("neurochess:motion", { detail: { enabled } }));
  }

  function stop() {
    revision++;
    enabled = false;
    pending = false;
    media?.revert();
    media = null;
    for (const scope of [...scopes]) scope.dispose();
    scopes.clear();
    announce();
  }

  if (!gsap || !ScrollTrigger || !window.IntersectionObserver) {
    root.dataset.decorativeMotion = "off";
    document.dispatchEvent(new CustomEvent("neurochess:motion", { detail: { enabled: false } }));
    return; // No pre-hidden content and no dependency on the animation libraries.
  }
  gsap.registerPlugin(ScrollTrigger);
  if (SplitText) gsap.registerPlugin(SplitText);

  function createScene(context) {
    const { wide, fine, contrast } = context.conditions;
    const distance = wide ? 48 : 22;
    const splits = [];
    const records = [];
    const elements = new Map();
    const generated = [];
    const classes = [];
    const cleanups = [];
    const scrollAnimations = [];
    const interactiveTweens = [];
    let disposed = false;
    let refreshTimer = 0;
    let visibilityFrame = 0;
    let localIntro = null;
    const q = (selector) => $(selector);
    const qa = (selector) => $$(selector);
    // Register cleanup before creating a split or tween, including partial setup failures.
    const scope = {
      suspend() {
        for (const record of records) sync(record);
        if (document.hidden) for (const tween of interactiveTweens) tween.pause();
      },
      focus(target) {
        for (const record of records) {
          if (record.loop || record.complete || !record.element.contains(target)) continue;
          finish(record);
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(refreshTimer);
        cancelAnimationFrame(visibilityFrame);
        observer.disconnect();
        for (const cleanup of cleanups) cleanup();
        for (const record of records) record.animation.kill();
        for (const { tween, st } of scrollAnimations) { st.kill(); tween.kill(); }
        for (const instance of splits.reverse()) instance.revert();
        for (const element of generated) element.remove();
        for (const [element, name] of classes) element.classList.remove(name);
        scopes.delete(scope);
      },
    };

    function addClass(element, name) {
      if (!element || element.classList.contains(name)) return;
      element.classList.add(name);
      classes.push([element, name]);
    }

    function listen(element, event, callback, options) {
      if (!element) return;
      element.addEventListener(event, callback, options);
      cleanups.push(() => element.removeEventListener(event, callback, options));
    }

    function insertDecoration(parent, className) {
      if (!parent) return null;
      const element = document.createElement("span");
      element.className = className;
      element.setAttribute("aria-hidden", "true");
      parent.append(element);
      generated.push(element);
      return element;
    }

    function split(element, mask = true) {
      if (!element || !SplitText) return null;
      const instance = SplitText.create(element, {
        type: "words",
        mask: mask ? "words" : undefined,
        wordsClass: mask ? "atelier-word" : "atelier-manifesto-word",
        reduceWhiteSpace: false,
        aria: element.matches("h1, h2, h3") ? "auto" : "none",
      });
      // Words reflow naturally on resize; line splitting is intentionally avoided.
      for (const word of instance.words) {
        if (mask) addClass(word.parentElement, "atelier-word-mask");
      }
      splits.push(instance);
      return instance;
    }

    function isVisible(element) {
      const rect = element.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
    }

    function finish(record) {
      record.complete = true;
      revealed.add(record.element);
      record.animation.totalProgress(1).pause();
    }

    function sync(record) {
      if (disposed || !enabled || document.hidden || record.complete) {
        record.animation.pause();
        return;
      }
      const rect = record.element.getBoundingClientRect();
      record.visible = rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
      // A fast scroll may skip an entire scene or leave it midway. Settle its
      // readable end state offscreen instead of freezing hidden words indefinitely.
      if (!record.loop && !record.visible && (rect.bottom <= 0 || revealed.has(record.element))) {
        finish(record);
        return;
      }
      if (!record.visible) {
        record.animation.pause();
        return;
      }
      if (keyboard && !record.loop) {
        finish(record);
      } else {
        if (!record.loop) revealed.add(record.element);
        record.animation.play();
      }
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        for (const record of elements.get(entry.target) || []) {
          record.visible = entry.isIntersecting && entry.intersectionRatio > 0;
          sync(record);
        }
      }
    }, { threshold: [0, 0.01, 0.12] });
    scopes.add(scope);

    function gate(animation, element, loop = false) {
      if (!animation || !element) return animation;
      const record = { animation, element, loop, complete: false, visible: isVisible(element) };
      records.push(record);
      if (!elements.has(element)) {
        elements.set(element, new Set());
        observer.observe(element);
      }
      elements.get(element).add(record);
      if (!loop) {
        const originalComplete = animation.eventCallback("onComplete");
        animation.eventCallback("onComplete", () => {
          record.complete = true;
          revealed.add(element);
          originalComplete?.();
        });
        if (revealed.has(element)) {
          finish(record);
          return animation;
        }
      }
      sync(record);
      return animation;
    }

    function maskHeading(element, trigger = element) {
      if (!element) return;
      const words = split(element)?.words;
      const timeline = gsap.timeline({ paused: true });
      if (words?.length) {
        timeline.from(words, {
          yPercent: 118, rotation: wide ? 2 : 0,
          duration: 1.22, ease: "expo.out", stagger: 0.055,
        });
      } else {
        timeline.from(element, { y: 24, opacity: 0, duration: 1.1, ease: "expo.out" });
      }
      gate(timeline, trigger);
    }

    function scroll(tween, trigger, start = "top bottom", end = "bottom top") {
      if (!tween || !trigger) return;
      const st = ScrollTrigger.create({
        trigger, animation: tween, start, end, scrub: true,
        invalidateOnRefresh: true,
      });
      scrollAnimations.push({ tween, st });
    }

    // A first visit is one composed entrance. Re-enabling never hides an already read hero.
    const title = q(".studio-hero h1");
    if (!hasEntered && isVisible(hero)) {
      const words = split(title, false)?.words;
      localIntro = gsap.timeline({ paused: true, delay: 0.08, onComplete: () => { hasEntered = true; } });
      if (words?.length) {
        localIntro.from(words, { y: wide ? 24 : 14, opacity: 0.8, rotation: wide ? 1 : 0, duration: 1.1, ease: "expo.out", stagger: 0.065 }, 0);
      }
      const support = $$(".studio-description, .hero-actions", hero);
      if (support.length) localIntro.from(support, { y: 18, opacity: 0.7, duration: 0.8, ease: "expo.out", stagger: 0.09 }, 0.38);
      const boardColumn = q(".studio-board-column");
      if (boardColumn) localIntro.from(boardColumn, { y: wide ? 54 : 24, scale: 0.97, opacity: 0.78, duration: 1.2, ease: "expo.out" }, 0.22);
      const bottom = q(".hero-bottom");
      if (bottom) localIntro.from(bottom, { y: 16, opacity: 0, duration: 1, ease: "expo.out" }, 0.76);
      gate(localIntro, hero);
      // GSAP smooths a long GPU compilation stall into short animation ticks.
      // Bound the entrance by wall time so its masks cannot strand the headline.
      const entranceDeadline = setTimeout(() => {
        if (disposed || !localIntro) return;
        localIntro.totalProgress(1).pause();
        hasEntered = true;
      }, 1800);
      cleanups.push(() => clearTimeout(entranceDeadline));
    } else {
      hasEntered = true;
    }

    // Only the camera subscriber receives progress. No FEN or board transforms here.
    ScrollTrigger.create({
      trigger: hero, start: "top top", end: "bottom top",
      onUpdate(self) {
        if (!enabled || document.hidden || !isVisible(hero)) return;
        document.dispatchEvent(new CustomEvent("neurochess:scene", { detail: { progress: self.progress } }));
      },
    });
    const orbit = q(".hero-orbit");
    if (orbit) gate(gsap.to(orbit, { rotation: 360, duration: wide ? 100 : 125, ease: "none", repeat: -1, paused: true }), hero, true);

    // The notation is a continuous rhythm, paused both outside the screen and on hover/focus.
    const ribbon = q(".move-ribbon");
    const track = q(".move-ribbon-track");
    if (ribbon && track) {
      const loop = gsap.to(track, { xPercent: -50, duration: wide ? 38 : 30, ease: "none", repeat: -1, paused: true });
      gate(loop, ribbon, true);
      let held = false;
      const hold = () => { held = true; loop.pause(); };
      const release = () => {
        held = false;
        if (enabled && !document.hidden && isVisible(ribbon)) loop.play();
      };
      listen(ribbon, "pointerenter", hold);
      listen(ribbon, "pointerleave", release);
      listen(ribbon, "focusin", hold);
      listen(ribbon, "focusout", release);
      // The portfolio's responsive ticker, bounded to this visible ribbon.
      listen(window, "wheel", (event) => {
        if (held || !enabled || document.hidden || !isVisible(ribbon)) return;
        gsap.to(loop, { timeScale: 1 + Math.min(Math.abs(event.deltaY) / 280, 1.4),
          duration: 0.16, overwrite: true,
          onComplete: () => gsap.to(loop, { timeScale: 1, duration: 1, ease: "power2.out", overwrite: true }),
        });
      }, { passive: true });
      // Visibility resumes through the same gate, not a separate always-running ticker.
      cleanups.push(() => { held = false; gsap.killTweensOf(loop); loop.kill(); });
      const record = records[records.length - 1];
      Object.defineProperty(record, "complete", { get: () => held });
    }
    // Scroll can race IntersectionObserver delivery. One frame updates the gates,
    // stops continuous layers and settles any content the reader has passed.
    listen(window, "scroll", () => {
      if (visibilityFrame || document.hidden) return;
      visibilityFrame = requestAnimationFrame(() => {
        visibilityFrame = 0;
        for (const record of records) sync(record);
      });
    }, { passive: true });

    for (const selector of [".insight-heading h2", ".preparation-heading h2", ".practice-heading h2", ".answers h2"]) {
      maskHeading(q(selector));
    }
    qa(".chapter-diagonal").forEach((element) => {
      const chapter = element.closest("section") || element;
      scroll(gsap.fromTo(element, { y: wide ? 54 : 20 }, { y: wide ? -54 : -20, ease: "none", paused: true }), chapter);
    });

    const diagonal = q(".chapter-diagonal path");
    if (diagonal) {
      const length = diagonal.getTotalLength();
      scroll(gsap.fromTo(diagonal, { strokeDasharray: length, strokeDashoffset: length }, {
        strokeDashoffset: 0, ease: "none", paused: true,
      }), q(".insight-chapter"), "top 90%", "bottom 65%");
    }

    // Report: the sheet settles first, then the comparison, explanation and final lesson unfold.
    const sheet = q(".lesson-sheet");
    if (sheet) {
      const report = gsap.timeline({ paused: true });
      report.from(sheet, { y: distance, rotation: wide ? -3 : -1, rotationX: wide ? 9 : 0, scale: 0.96, opacity: 0, duration: 1.3, ease: "expo.out" }, 0);
      const notation = q(".insight-notation");
      if (notation) report.from(notation, { y: 18, opacity: 0, duration: 1, ease: "expo.out" }, 0.2);
      const path = q(".insight-notation path");
      if (path) {
        const length = path.getTotalLength();
        report.fromTo(path, { strokeDasharray: length, strokeDashoffset: length }, { strokeDashoffset: 0, duration: 1.1, ease: "power2.inOut" }, 0.38);
      }
      const lines = qa(".lesson-line");
      if (lines.length) report.from(lines, { y: 25, opacity: 0, duration: 1.1, ease: "expo.out", stagger: 0.13 }, 0.44);
      const takeaway = q(".lesson-takeaway");
      if (takeaway) report.from(takeaway, { clipPath: "inset(0 100% 0 0)", duration: 1.1, ease: "power3.inOut" }, 0.78);
      gate(report, sheet);
    }

    // Paper is a separate spatial layer; the moving stages never change the written moves.
    const stage = q(".paper-stage");
    const scoresheet = q(".scoresheet");
    if (stage && scoresheet) {
      const paper = gsap.timeline({ paused: true });
      paper.from(scoresheet, { y: 44, x: wide ? -22 : -8, rotation: wide ? -9 : -5, scale: 0.95, opacity: 0, duration: 1.35, ease: "expo.out" }, 0);
      const pencil = q(".paper-pencil");
      if (pencil) paper.from(pencil, { y: -38, x: 14, rotation: 8, opacity: 0, duration: 1.2, ease: "expo.out" }, 0.18);
      const file = q(".file-token");
      if (file) paper.from(file, { x: wide ? 42 : 18, y: 24, rotation: 5, scale: 0.95, opacity: 0, duration: 1.15, ease: "expo.out" }, 0.55);
      const critical = q(".critical-move");
      if (critical) {
        const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        mark.setAttribute("viewBox", "0 0 140 64");
        mark.setAttribute("class", "atelier-paper-circle");
        mark.setAttribute("aria-hidden", "true");
        const stroke = document.createElementNS("http://www.w3.org/2000/svg", "path");
        stroke.setAttribute("d", "M120 10C66-7 4 8 8 34S137 68 132 31C130 10 76 0 38 12");
        mark.append(stroke); critical.append(mark); generated.push(mark);
        const length = stroke.getTotalLength();
        paper.fromTo(stroke, { strokeDasharray: length, strokeDashoffset: length },
          { strokeDashoffset: 0, duration: 0.85, ease: "power2.inOut" }, 0.85);
      }
      gate(paper, stage);
      scroll(gsap.fromTo(stage, { y: wide ? 22 : 8 }, { y: wide ? -30 : -10, ease: "none", paused: true }), stage);
    }

    qa(".preparation-steps article").forEach((article, index) => {
      const line = insertDecoration(article, "atelier-step-rule");
      addClass(article, "atelier-step");
      const sequence = gsap.timeline({ paused: true });
      sequence.from(article.children[1] || article, { y: 22, opacity: 0, duration: 1.1, ease: "expo.out" }, 0);
      const number = article.querySelector(".step-index");
      if (number) sequence.from(number, { y: 18, opacity: 0, duration: 1, ease: "expo.out" }, 0.08);
      sequence.from(line, { scaleX: 0, transformOrigin: "left center", duration: 1.2, ease: "power3.inOut" }, 0.12 + index * 0.035);
      gate(sequence, article);
    });

    // No counting invented prices: actual price words enter, then the full row becomes quiet.
    qa(".price-row").forEach((row, index) => {
      addClass(row, "atelier-price");
      const line = insertDecoration(row, "atelier-price-rule");
      const amount = row.querySelector(".price-amount");
      const priceWords = split(amount)?.words;
      const price = gsap.timeline({ paused: true });
      const title = row.querySelector(".price-title");
      const number = row.querySelector(".price-index");
      const detail = row.querySelector(".price-per");
      if (number) price.from(number, { x: -16, opacity: 0, duration: 1, ease: "expo.out" }, 0);
      if (title) price.from(title, { y: 26, opacity: 0, duration: 1.15, ease: "expo.out" }, 0.06);
      if (priceWords?.length) price.from(priceWords, { yPercent: 115, duration: 1.3, ease: "expo.out", stagger: 0.055 }, 0.1 + index * 0.03);
      if (detail) price.from(detail, { y: 14, opacity: 0, duration: 1, ease: "expo.out" }, 0.25);
      price.from(line, { scaleX: 0, transformOrigin: "left center", duration: 1.25, ease: "power3.inOut" }, 0.12);
      gate(price, row);
    });

    qa(".faq-list details").forEach((detail, index) => {
      const reveal = gsap.timeline({ paused: true }).from(detail, {
        y: 18, opacity: 0, duration: 1, delay: Math.min(index, 2) * 0.04, ease: "expo.out",
      });
      gate(reveal, detail);
      listen(detail, "toggle", () => {
        const answer = detail.querySelector("p");
        if (detail.open && answer && enabled && !document.hidden) {
          const response = gsap.fromTo(answer, { y: 7, opacity: 0.65 },
            { y: 0, opacity: 1, duration: 0.24, ease: "power2.out", overwrite: true, clearProps: "transform,opacity" });
          interactiveTweens.push(response);
        }
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
          if (!disposed && enabled) ScrollTrigger.refresh();
        }, 300);
      });
    });

    const closing = q(".closing-chapter");
    if (closing) {
      if (wide) {
        scroll(gsap.fromTo(closing, { clipPath: "inset(0% 5% 0% 5% round 38px)" }, {
          clipPath: "inset(0% 0% 0% 0% round 0px)", ease: "none", paused: true,
        }), closing, "top 96%", "top 26%");
      } else {
        // A small composited scale replaces a full-screen clip repaint on touch devices.
        scroll(gsap.fromTo(closing, { scale: 0.97 }, { scale: 1, ease: "none", paused: true }), closing, "top 94%", "top 58%");
      }
      const end = gsap.timeline({ paused: true });
      const words = split(q(".closing-content h2"))?.words;
      if (words?.length) end.from(words, { yPercent: 118, duration: 1.35, stagger: 0.065, ease: "expo.out" }, 0);
      const support = qa(".closing-content p, .closing-content .button");
      if (support.length) end.from(support, { y: 24, opacity: 0, duration: 1.15, stagger: 0.1, ease: "expo.out" }, 0.35);
      const path = q(".closing-move svg path");
      if (path) {
        const length = path.getTotalLength();
        end.fromTo(path, { strokeDasharray: length, strokeDashoffset: length }, {
          strokeDashoffset: 0, duration: 1.4, ease: "power2.inOut",
        }, 0.2);
      }
      gate(end, closing);
    }

    // Mouse-only feedback is decoupled from the board camera and keyboard focus.
    if (fine) {
      qa(".button, [data-magnet]").forEach((button) => {
        addClass(button, "atelier-button");
        const x = gsap.quickTo(button, "x", { duration: 0.22, ease: "power3.out" });
        const y = gsap.quickTo(button, "y", { duration: 0.22, ease: "power3.out" });
        interactiveTweens.push(x.tween, y.tween);
        const reset = () => { x(0); y(0); };
        listen(button, "pointermove", (event) => {
          if (keyboard || document.hidden || !enabled || event.pointerType === "touch" || (localIntro && localIntro.progress() < 1)) return;
          const rect = button.getBoundingClientRect();
          x(gsap.utils.clamp(-7, 7, (event.clientX - rect.left - rect.width / 2) * 0.13));
          y(gsap.utils.clamp(-4, 4, (event.clientY - rect.top - rect.height / 2) * 0.18));
        });
        listen(button, "pointerleave", reset);
        listen(button, "focus", () => {
          x.tween.pause(); y.tween.pause();
          gsap.set(button, { x: 0, y: 0 });
        });
        cleanups.push(() => { x.tween.kill(); y.tween.kill(); });
      });
      const light = insertDecoration(hero, "atelier-spotlight");
      const x = gsap.quickTo(light, "x", { duration: 0.65, ease: "power3.out" });
      const y = gsap.quickTo(light, "y", { duration: 0.65, ease: "power3.out" });
      const alpha = gsap.quickTo(light, "opacity", { duration: 0.24, ease: "power2.out" });
      interactiveTweens.push(x.tween, y.tween, alpha.tween);
      listen(hero, "pointermove", (event) => {
        if (keyboard || document.hidden || !enabled || event.pointerType === "touch") return;
        const rect = hero.getBoundingClientRect();
        x(event.clientX - rect.left); y(event.clientY - rect.top); alpha(1);
      });
      listen(hero, "pointerleave", () => alpha(0));
      cleanups.push(() => { x.tween.kill(); y.tween.kill(); alpha.tween.kill(); });
    }

    return () => scope.dispose();
  }

  async function configure() {
    stop();
    const run = revision;
    if (!requested || (reduced.matches && !explicitReducedConsent)) return;
    pending = true;
    await Promise.race([document.fonts?.ready || Promise.resolve(), new Promise((resolve) => setTimeout(resolve, 1400))]);
    if (run !== revision) return;
    pending = false;
    if (document.hidden) return;
    enabled = true;
    announce();
    try {
      media = gsap.matchMedia();
      media.add({
        wide: "(min-width: 900px)",
        narrow: "(max-width: 899px)",
        fine: "(hover: hover) and (pointer: fine)",
        contrast: "(prefers-contrast: more)",
      }, createScene, main);
      ScrollTrigger.refresh();
    } catch (error) {
      stop();
      console.warn("[NeuroChessAI] Decorative motion unavailable; static content remains.", error);
    }
  }

  toggle?.addEventListener("click", () => {
    requested = !(enabled || pending);
    explicitReducedConsent = requested && reduced.matches;
    try { localStorage.setItem(storageKey, requested ? "on" : "off"); } catch (_) { /* optional */ }
    void configure();
  });
  reduced.addEventListener("change", () => {
    explicitReducedConsent = false;
    void configure();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Tab" || event.key.startsWith("Arrow") || event.key === "Enter" || event.key === " ") keyboard = true;
  }, true);
  document.addEventListener("pointerdown", () => { keyboard = false; }, true);
  document.addEventListener("focusin", (event) => {
    if (keyboard) for (const scope of scopes) scope.focus(event.target);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !enabled && requested && (!reduced.matches || explicitReducedConsent)) {
      void configure();
      return;
    }
    for (const scope of scopes) scope.suspend();
    if (!document.hidden && enabled) ScrollTrigger.update();
  });
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", (event) => { if (event.persisted) void configure(); });
  void configure();
})();
