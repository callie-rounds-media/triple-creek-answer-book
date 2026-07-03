/*
 * Browser semantic layer. Loads the SAME MiniLM model the answers were embedded
 * with (from CDN), so a typed question lands in the same meaning-space as the
 * precomputed answer vectors. Cached by the browser after first load.
 */
window.TCRSemantic = (function () {
  var extractor = null, ready = false, loading = false, failed = false;
  var readyCbs = [], progressCbs = [];

  async function load() {
    if (ready || loading) return;
    loading = true;
    try {
      var mod = await import("https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2");
      mod.env.allowLocalModels = false;
      mod.env.useBrowserCache = true;
      extractor = await mod.pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
        quantized: true,
        progress_callback: function (p) {
          if (p && p.status === "progress" && p.file && /\.onnx$/.test(p.file)) {
            progressCbs.forEach(function (f) { f(Math.round(p.progress || 0)); });
          }
        }
      });
      ready = true;
    } catch (e) {
      console.warn("Semantic layer failed to load; using lexical fallback.", e);
      failed = true;
    }
    loading = false;
    readyCbs.forEach(function (f) { f(ready); });
  }

  async function embed(text) {
    if (!ready || !extractor) return null;
    try {
      var o = await extractor(text || " ", { pooling: "mean", normalize: true });
      return Array.from(o.data);
    } catch (e) { return null; }
  }

  return {
    load: load, embed: embed,
    isReady: function () { return ready; },
    isFailed: function () { return failed; },
    onReady: function (f) { if (ready) f(true); else readyCbs.push(f); },
    onProgress: function (f) { progressCbs.push(f); }
  };
})();
