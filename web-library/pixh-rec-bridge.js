/* PIXH In-Game Screen Recorder Bridge v2 (Full-Screen 2D-Direct + WebGL-Safe + MP4-First + Low-Lag 24fps)
 * Place at: pixh-game-hub/pixh-rec-bridge.js
 * Add 1 line before </body> in each game's index.html:
 *   <script src="/pixh-rec-bridge.js?v=2"></script>
 */
(function () {
  if (window.__PIXH_REC_BRIDGE_LOADED__) return;
  window.__PIXH_REC_BRIDGE_LOADED__ = true;

  const THEMES = {
    arctic:  { bgTop: "#040b18", bgBot: "#08172e", accent: "#00f5ff", accent2: "#3b82f6", text: "#eef6ff", bezel: "rgba(0, 245, 255, 0.34)" },
    neon:    { bgTop: "#09041a", bgBot: "#150a2e", accent: "#c084fc", accent2: "#00f5ff", text: "#f5f3ff", bezel: "rgba(192, 132, 252, 0.38)" },
    emerald: { bgTop: "#031614", bgBot: "#062b26", accent: "#10b981", accent2: "#34d399", text: "#ecfdf5", bezel: "rgba(16, 185, 129, 0.36)" },
    ember:   { bgTop: "#1a0706", bgBot: "#2b0d09", accent: "#fb923c", accent2: "#f43f5e", text: "#fff7ed", bezel: "rgba(251, 146, 60, 0.36)" },
    stealth: { bgTop: "#090d14", bgBot: "#111827", accent: "#e2e8f0", accent2: "#38bdf8", text: "#f8fafc", bezel: "rgba(226, 232, 240, 0.26)" }
  };

  const MIME_CANDIDATES = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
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

  function resolveTheme(game, borderStyle) {
    if (borderStyle && borderStyle !== "auto" && THEMES[borderStyle]) return THEMES[borderStyle];
    const hay = `${game?.id || ""} ${game?.title || ""} ${game?.category || ""} ${(game?.tags || []).join(" ")} ${game?.theme || ""}`.toLowerCase();
    if (/(cyber|neon|synth|space|laser|drift|retro)/.test(hay)) return THEMES.neon;
    if (/(emerald|sail|ocean|jungle|forest|island|green)/.test(hay)) return THEMES.emerald;
    if (/(fire|lava|volcano|boss|battle|combat|war|flame)/.test(hay)) return THEMES.ember;
    if (/(shadow|stealth|ops|ninja|dark|sniper)/.test(hay)) return THEMES.stealth;
    return THEMES.arctic;
  }

  function isWebGLCanvas(canvas) {
    try {
      // If getContext("2d") returns null on an existing initialized canvas, it is WebGL/WebGPU
      return !canvas.getContext("2d");
    } catch {
      return true;
    }
  }

  function drawWordmark(ctx, x, y, scale, accentColor, mainColor) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = accentColor;
    ctx.beginPath();
    ctx.moveTo(12, 10); ctx.lineTo(54, 10);
    ctx.bezierCurveTo(65, 10, 72, 17, 72, 28);
    ctx.bezierCurveTo(72, 39, 65, 46, 54, 46);
    ctx.lineTo(26, 46); ctx.lineTo(26, 62); ctx.lineTo(12, 62); ctx.lineTo(12, 34); ctx.lineTo(50, 34);
    ctx.bezierCurveTo(54.5, 34, 57.5, 31.5, 57.5, 28);
    ctx.bezierCurveTo(57.5, 24.5, 54.5, 22, 50, 22);
    ctx.lineTo(12, 22); ctx.closePath(); ctx.fill();
    ctx.fillStyle = mainColor;
    ctx.fillRect(88, 10, 14, 52);
    ctx.beginPath();
    ctx.moveTo(120, 10); ctx.lineTo(137, 10); ctx.lineTo(155, 32);
    ctx.lineTo(173, 10); ctx.lineTo(190, 10); ctx.lineTo(164, 41);
    ctx.lineTo(191, 62); ctx.lineTo(173, 62); ctx.lineTo(155, 47);
    ctx.lineTo(137, 62); ctx.lineTo(119, 62); ctx.lineTo(146, 41);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(206, 10); ctx.lineTo(220, 10); ctx.lineTo(220, 30);
    ctx.lineTo(244, 30); ctx.lineTo(244, 10); ctx.lineTo(258, 10);
    ctx.lineTo(258, 62); ctx.lineTo(244, 62); ctx.lineTo(244, 42);
    ctx.lineTo(220, 42); ctx.lineTo(220, 62); ctx.lineTo(206, 62);
    ctx.closePath(); ctx.fill();
    ctx.restore();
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
    rafId: null,
    startMs: 0,
    lastDrawMs: 0,
    srcVideo: null,
    srcStream: null,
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

  function cleanupStreams() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = null;
    if (state.srcStream) {
      try { state.srcStream.getTracks().forEach((t) => t.stop()); } catch {}
      state.srcStream = null;
    }
    if (state.srcVideo) {
      try { state.srcVideo.pause(); state.srcVideo.srcObject = null; } catch {}
      state.srcVideo = null;
    }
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
    if (!srcCanvas) {
      post({ type: "PIXH_REC_ERROR", reason: "No game canvas found yet. Tap again once gameplay starts." });
      return;
    }

    // Only pipe through captureStream -> <video> for WebGL/3D canvases (2D canvases draw directly at 100% full buffer!)
    const useWebGLPipe = isWebGLCanvas(srcCanvas);
    let srcVideo = null;
    let srcStream = null;
    if (useWebGLPipe) {
      try {
        if (typeof srcCanvas.captureStream === "function") {
          srcStream = srcCanvas.captureStream(24);
          srcVideo = document.createElement("video");
          srcVideo.srcObject = srcStream;
          srcVideo.muted = true;
          srcVideo.playsInline = true;
          await srcVideo.play();
        }
      } catch {
        srcVideo = null;
        srcStream = null;
      }
    }

    const r = srcCanvas.getBoundingClientRect();
    const initW = r.width || srcCanvas.width || window.innerWidth;
    const initH = r.height || srcCanvas.height || window.innerHeight;
    const isPortrait = initH >= initW;
    const W = isPortrait ? 540 : 960;
    const H = isPortrait ? 960 : 540;

    const comp = document.createElement("canvas");
    comp.dataset.pixhComp = "1";
    comp.width = W;
    comp.height = H;
    const ctx = comp.getContext("2d", { alpha: false });

    const game = cfg?.game || { id: "pixh", title: document.title || "PIXH GAME" };
    const th = resolveTheme(game, cfg?.borderStyle || "auto");
    const playerHandle = `@${String(cfg?.playerName || "PIXH_Player").replace(/^@/, "")}`;
    const gameTitle = String(game.title || "PIXH GAME").toUpperCase().slice(0, 24);

    // Pre-cache static background gradient (zero per-frame gradient allocation)
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, th.bgTop);
    bgGrad.addColorStop(1, th.bgBot);

    state.active = true;
    state.game = game;
    state.chunks = [];
    state.startMs = Date.now();
    state.lastDrawMs = 0;
    state.srcVideo = srcVideo;
    state.srcStream = srcStream;

    const drawFrame = (now) => {
      if (!state.active) return;
      state.rafId = requestAnimationFrame(drawFrame);
      // Throttle to ~24fps to keep mobile gameplay & exit buttery smooth
      if (state.lastDrawMs && (now - state.lastDrawMs) < 40) return;
      state.lastDrawMs = now;

      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Slim esports bars (~88% of video is pure full-screen gameplay)
      const padX = isPortrait ? 12 : 16;
      const topBar = isPortrait ? 56 : 44;
      const botBar = isPortrait ? 42 : 36;
      const maxW = W - padX * 2;
      const maxH = H - topBar - botBar;

      const liveCanvas = findLargestCanvas() || srcCanvas;
      const useVideo = useWebGLPipe && srcVideo && srcVideo.readyState >= 2 && srcVideo.videoWidth > 0;

      // Measure true rendered aspect ratio from CSS rect (fallback to buffer dims)
      const rect = liveCanvas ? liveCanvas.getBoundingClientRect() : null;
      const aspW = Math.max(1, (rect && rect.width > 10) ? rect.width : (useVideo ? srcVideo.videoWidth : (liveCanvas?.width || maxW)));
      const aspH = Math.max(1, (rect && rect.height > 10) ? rect.height : (useVideo ? srcVideo.videoHeight : (liveCanvas?.height || maxH)));

      // Exact CONTAIN fit: 100% of full game screen visible with ZERO edge cropping
      const scale = Math.min(maxW / aspW, maxH / aspH);
      const vw = Math.round(aspW * scale);
      const vh = Math.round(aspH * scale);
      const vx = Math.round((W - vw) / 2);
      const vy = Math.round(topBar + (maxH - vh) / 2);
      const cut = 12;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
      ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
      ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
      ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
      ctx.closePath();
      ctx.clip();

      try {
        if (useVideo) {
          // 5-arg drawImage maps the entire video frame edge-to-edge without DPR clipping
          ctx.drawImage(srcVideo, vx, vy, vw, vh);
        } else if (liveCanvas && liveCanvas.width > 0 && liveCanvas.height > 0) {
          ctx.drawImage(liveCanvas, 0, 0, liveCanvas.width, liveCanvas.height, vx, vy, vw, vh);
        }
      } catch {}
      ctx.restore();

      // Sleek PIXH chamfered bezel hugging the exact full game screen
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
      ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
      ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
      ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
      ctx.closePath();
      ctx.stroke();

      // Slim Top Bar: Wordmark + Game Title + REC Timer
      drawWordmark(ctx, padX, isPortrait ? 14 : 11, isPortrait ? 0.3 : 0.27, th.accent, th.text);
      ctx.fillStyle = th.text;
      ctx.font = `800 ${isPortrait ? 13 : 12.5}px Inter, system-ui, sans-serif`;
      ctx.fillText(gameTitle, padX + (isPortrait ? 88 : 80), isPortrait ? 32 : 27);

      const sec = Math.floor((Date.now() - state.startMs) / 1000);
      const tStr = `REC ${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
      ctx.font = "800 11px Inter, system-ui, sans-serif";
      const tw = ctx.measureText(tStr).width + 24;
      const bx = W - padX - tw, by = isPortrait ? 15 : 10;
      ctx.fillStyle = "rgba(255,59,92,0.22)";
      ctx.strokeStyle = "#ff3b5c";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(bx, by, tw, 22, 99);
      else ctx.rect(bx, by, tw, 22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ff3b5c";
      ctx.beginPath();
      ctx.arc(bx + 10, by + 11, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(tStr, bx + 18, by + 15);

      // Slim Footer Bar
      const footY = H - (isPortrait ? 16 : 13);
      ctx.fillStyle = th.accent;
      ctx.font = `700 ${isPortrait ? 12.5 : 11.5}px Inter, system-ui, sans-serif`;
      ctx.fillText(playerHandle, padX + 2, footY);
      const promo = "PIXH GAMES STORE";
      ctx.fillStyle = "rgba(238,246,255,0.72)";
      ctx.font = "700 11px Inter, system-ui, sans-serif";
      ctx.fillText(promo, W - padX - ctx.measureText(promo).width - 2, footY);
    };

    state.rafId = requestAnimationFrame(drawFrame);

    try {
      const outStream = comp.captureStream(24);
      const mime = pickBestMime();
      const mr = mime
        ? new MediaRecorder(outStream, { mimeType: mime, videoBitsPerSecond: 1600000 })
        : new MediaRecorder(outStream);
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) state.chunks.push(e.data); };
      mr.onstop = async () => {
        cleanupStreams();
        try {
          const finalMime = (mr.mimeType || mime || "video/mp4").split(";")[0];
          const blob = new Blob(state.chunks, { type: finalMime });
          const buffer = await blob.arrayBuffer();
          post({
            type: "PIXH_REC_RESULT",
            gameId: game.id,
            title: game.title,
            mimeType: finalMime,
            sizeMb: (blob.size / (1024 * 1024)).toFixed(2),
            buffer
          }, [buffer]);
        } catch {
          post({ type: "PIXH_REC_ERROR", reason: "Failed to finalize recording." });
        }
      };
      state.recorder = mr;
      mr.start(300);
      post({ type: "PIXH_REC_STARTED" });
    } catch {
      state.active = false;
      cleanupStreams();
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
      cleanupStreams();
      post({ type: "PIXH_REC_STOPPED_EMPTY" });
      return;
    }
    try { mr.stop(); } catch {
      cleanupStreams();
      post({ type: "PIXH_REC_STOPPED_EMPTY" });
    }
  }

  window.addEventListener("message", (event) => {
    const d = event && event.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "PIXH_REC_PING") post({ type: "PIXH_REC_BRIDGE_READY", version: 2 });
    else if (d.type === "PIXH_REC_START") startRecording(d);
    else if (d.type === "PIXH_REC_STOP") stopRecording();
  });

  post({ type: "PIXH_REC_BRIDGE_READY", version: 2 });
})();
