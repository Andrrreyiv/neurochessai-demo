/* The HTML board is usable before this optional 3D enhancement starts. */
(() => {
  "use strict";
  const board = document.querySelector("[data-hero-board]");
  const source = document.currentScript?.src;
  if (!board || !source) return;
  const mount = board.closest('.studio-board-mount');
  const refreshPoster = () => {
    const poster = mount?.querySelector(`[data-board-poster="${mount.dataset.posterState || 'base'}"]`);
    if (poster?.complete) mount.classList.toggle('has-board-poster', !!poster.naturalWidth);
  };
  mount?.querySelectorAll('[data-board-poster]').forEach(poster => {
    poster.addEventListener('load', refreshPoster);
    poster.addEventListener('error', refreshPoster);
  });
  refreshPoster();
  const moduleUrl = new URL("board3d.bundle.js", source).href;
  let requested = false;
  let observer;
  function enhance() {
    if (requested || document.hidden) return;
    requested = true;
    // Give the HTML position a paint opportunity before compiling any GPU work.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const load = () => {
        if (document.hidden) { requested = false; return; }
        observer?.disconnect();
        board.dataset.rendererStatus = "loading";
        import(moduleUrl).catch(() => {
          board.dataset.rendererStatus = "fallback-module";
        });
      };
      if (window.requestIdleCallback) requestIdleCallback(load, { timeout: 600 });
      else setTimeout(load, 0);
    }));
  }
  if (window.IntersectionObserver) {
    observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting) && !document.hidden) {
        enhance();
      }
    }, { rootMargin: "240px" });
    observer.observe(board);
  } else enhance();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || requested) return;
    const rect = board.getBoundingClientRect();
    if (rect.bottom > -240 && rect.top < innerHeight + 240) enhance();
  });
})();
