// The journal lives in IndexedDB. The worker caches only application files so a
// meal photo or a provider response can never end up in an offline asset cache.
if (window.isSecureContext && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(error => {
      console.warn("离线资源尚未准备好", error.name);
    });
  });
}
