(() => {
  const entry = document.getElementById("tabEntry");
  const nav = document.getElementById("bottomNav");
  if (!entry || !nav) return;
  let queued = false;
  function update() {
    queued = false;
    const visible = entry.getClientRects().length > 0 && !entry.classList.contains("hidden");
    const active = document.activeElement;
    const editing = active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
    const viewportHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    const keyboardOpen = editing || document.body.classList.contains("keyboard-open") || viewportHeight < window.innerHeight - 100;
    const bottom = nav.getClientRects().length ? nav.getBoundingClientRect().top : viewportHeight;
    const content = [...entry.children].filter(el => el.getClientRects().length > 0);
    const fits = content.every(el => el.getBoundingClientRect().bottom <= bottom + 1);
    document.documentElement.classList.toggle("entry-screen-fits", visible && !keyboardOpen && fits);
  }
  function schedule() { if (!queued) { queued = true; requestAnimationFrame(update); } }
  const observer = new MutationObserver(schedule);
  observer.observe(entry, { attributes: true, subtree: true, attributeFilter: ["class", "style", "hidden"] });
  observer.observe(nav, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  if (window.ResizeObserver) {
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(entry);
    resizeObserver.observe(nav);
  }
  window.addEventListener("resize", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  document.addEventListener("focusin", schedule);
  document.addEventListener("focusout", schedule);
  schedule();
})();
