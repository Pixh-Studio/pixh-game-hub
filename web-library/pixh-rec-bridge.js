/* PIXH In-Game Screen Recorder Bridge v4 (Ultra-Light Direct Canvas Capture — Zero In-Game Lag)
 * Place at: pixh-game-hub/pixh-rec-bridge.js
 * In each game's index.html before </body>:
 *   <script src="/pixh-rec-bridge.js?v=4"></script>
 */
(function () {
  if (window.__PIXH_REC_BRIDGE_LOADED__) return;
  window.__PIXH_REC_BRIDGE_LOADED__ = true;

  const MIME_CANDIDATES = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=h264",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/webm"
  ];

  function pickBestMime() {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
    return MIME_CANDIDATES.find((m) => {
      try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
    }) || "";
  }

  function findLargestCanvas() {
    const list = Array.from(document.querySelectorAll("canvas")).filter((c) => {
      if (c.dataset.pixhComp === "1") return false;
      const r = c.getBoundingClientRect();
      return (c.width > 0 && c.height > 0) || (r.width > 40 && r.height > 40);
    });
    if (!list.length) return null;
    list.sort((a, b) => (b.width * b.height) - (a.width * a.height));
    return list[0];
  }

  const state = {
    active: false,
    recorder: null,
    chunks: [],
    stream: null,
    startMs: 0,
    game: null
  };

  function post(payload, transfer) {
    try {
      if (window.parent && window.parent !== window) {
        if (transfer) window.parent.postMessage(payload, "*", transfer);
        else window.parent.postMessage(payload, "*");
      }
    } catch {}
  }

  function cleanup() {
    if (state.stream) {
      try { state.stream.getTracks().forEach((t) => t.stop()); } catch {}
      state.stream = null;
    }
    state.recorder = null;
  }

  async function startRecording(cfg) {
    if (state.active) return;
    if (typeof MediaRecorder === "undefined") {
      post({ type: "PIXH_REC_ERROR", reason: "MediaRecorder is not supported on this device." });
      return;
    }

    let srcCanvas = findLargestCanvas();
    for (let i = 0; !srcCanvas && i < 12; i++) {
      await new Promise((r) => setTimeout(r, 250));
      srcCanvas = findLargestCanvas();
    }
    if (!srcCanvas || typeof srcCanvas.captureStream !== "function") {
      post({ type: "PIXH_REC_ERROR", reason: "No recordable game canvas found yet. Tap again once gameplay starts." });
      return;
    }

    const game = cfg?.game || { id: "pixh", title: document.title || "PIXH GAME" };
    state.active = true;
    state.game = game;
    state.chunks = [];
    state.startMs = Date.now();

    try {
      // Direct zero-overhead capture: 100% full game screen, native aspect, zero compositor CPU load
      const stream = srcCanvas.captureStream(24);
      state.stream = stream;
      const mime = pickBestMime();
      const mr = mime
        ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1800000 })
        : new MediaRecorder(stream);

      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) state.chunks.push(e.data); };
      mr.onstop = async () => {
        const durationMs = Math.max(1000, Date.now() - state.startMs);
        cleanup();
        try {
          const finalMime = (mr.mimeType || mime || "video/mp4").split(";")[0];
          const blob = new Blob(state.chunks, { type: finalMime });
          const buffer = await blob.arrayBuffer();
          post({
            type: "PIXH_REC_RESULT",
            gameId: game.id,
            title: game.title,
            mimeType: finalMime,
            durationMs,
            sizeMb: (blob.size / (1024 * 1024)).toFixed(2),
            buffer
          }, [buffer]);
        } catch {
          post({ type: "PIXH_REC_ERROR", reason: "Failed to finalize recording." });
        }
      };

      state.recorder = mr;
      mr.start();
      post({ type: "PIXH_REC_STARTED" });
    } catch {
      state.active = false;
      cleanup();
      post({ type: "PIXH_REC_ERROR", reason: "Could not start video encoder on this device." });
    }
  }

  function stopRecording() {
    if (!state.active) {
      post({ type: "PIXH_REC_STOPPED_EMPTY" });
      return;
    }
    state.active = false;
    const mr = state.recorder;
    if (!mr || mr.state === "inactive") {
      cleanup();
      post({ type: "PIXH_REC_STOPPED_EMPTY" });
      return;
    }
    try { mr.stop(); } catch {
      cleanup();
      post({ type: "PIXH_REC_STOPPED_EMPTY" });
    }
  }

  window.addEventListener("message", (event) => {
    const d = event && event.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "PIXH_REC_PING") post({ type: "PIXH_REC_BRIDGE_READY", version: 4 });
    else if (d.type === "PIXH_REC_START") startRecording(d);
    else if (d.type === "PIXH_REC_STOP") stopRecording();
  });

  post({ type: "PIXH_REC_BRIDGE_READY", version: 4 });
})();
