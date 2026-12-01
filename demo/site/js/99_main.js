/* ===================================================================== boot */
(function boot() {
  initShell();
  route();
  updateTransport();
  requestAnimationFrame(loop);
  document.addEventListener("visibilitychange", () => { lastT = 0; });
  window.__ready = true;
})();
