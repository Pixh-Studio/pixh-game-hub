/* PIXH In-Game Screen Recorder Bridge (Same-Origin Canvas + WebGL-Safe 30fps Compositor)
 * Place at: pixh-game-hub/pixh-rec-bridge.js
 * Add 1 line before </body> in each game's index.html:
 *   <script src="/pixh-rec-bridge.js"></script>
 */
(function () {
  if (window.__PIXH_REC_BRIDGE_LOADED__) return;
  window.__PIXH_REC_BRIDGE_LOADED__ = true;

  const THEMES = {
    arctic:  { bgTop: "#040b18", bgBot: "#08172e", accent: "#00f5ff", accent2: "#3b82f6", text: "#eef6ff", bezel: "rgba(0, 245, 255, 0.32)" },
    neon:    { bgTop: "#09041a", bgBot: "#150a2e", accent: "#c084fc", accent2: "#00f5ff", text: "#f5f3ff", bezel: "rgba(192, 132, 252, 0.36)" },
    emerald: { bgTop: "#031614", bgBot: "#062b26", accent: "#10b981", accent2: "#34d399", text: "#ecfdf5", bezel: "rgba(16, 185, 129, 0.34)" },
    ember:   { bgTop: "#1a0706", bgBot: "#2b0d09", accent: "#fb923c", accent2: "#f43f5e", text: "#fff7ed", bezel: "rgba(251, 146, 60, 0.34)" },
    stealth: { bgTop: "#090d14", bgBot: "#111827", accent: "#e2e8f0", accent2: "#38bdf8", text: "#f8fafc", bezel: "rgba(226, 232, 240, 0.24)" }
  };

  function resolveTheme(game, borderStyle) {
    if (borderStyle && borderStyle !== "auto" && THEMES[borderStyle]) return THEMES[borderStyle];
    const hay = `${game?.id || ""} ${game?.title || ""} ${game?.category || ""} ${(game?.tags || []).join(" ")} ${game?.theme || ""}`.toLowerCase();
    if (/(cyber|neon|synth|space|laser|drift|retro)/.test(hay)) return THEMES.neon;
    if (/(emerald|sail|ocean|jungle|forest|island|green)/.test(hay)) return THEMES.emerald;
    if (/(fire|lava|volcano|boss|battle|combat|war|flame)/.test(hay)) return THEMES.ember;
    if (/(shadow|stealth|ops|ninja|dark|sniper)/.test(hay)) return THEMES.stealth;
    return THEMES.arctic;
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

    // Wait briefly if game canvas is still mounting
    let srcCanvas = findLargestCanvas();
    for (let i = 0; !srcCanvas && i < 12; i++) {
      await new Promise((r) => setTimeout(r, 250));
      srcCanvas = findLargestCanvas();
    }
    if (!srcCanvas) {
      post({ type: "PIXH_REC_ERROR", reason: "No game canvas found yet. Tap again once gameplay starts." });
      return;
    }

    // WebGL-safe capture: pipe sourceCanvas.captureStream(30) into an offscreen <video>
    // so Three.js / WebGL games (preserveDrawingBuffer: false) never draw black frames
    let srcVideo = null;
    let srcStream = null;
    try {
      if (typeof srcCanvas.captureStream === "function") {
        srcStream = srcCanvas.captureStream(30);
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

    const isPortrait = window.innerHeight > window.innerWidth;
    const W = isPortrait ? 540 : 960;
    const H = isPortrait ? 960 : 540;
    const comp = document.createElement("canvas");
    comp.dataset.pixhComp = "1";
    comp.width = W;
    comp.height = H;
    const ctx = comp.getContext("2d");

    const game = cfg?.game || { id: "pixh", title: document.title || "PIXH GAME" };
    const th = resolveTheme(game, cfg?.borderStyle || "auto");
    const playerHandle = `@${String(cfg?.playerName || "PIXH_Player").replace(/^@/, "")}`;
    const gameTitle = String(game.title || "PIXH GAME").toUpperCase().slice(0, 26);

    state.active = true;
    state.game = game;
    state.chunks = [];
    state.startMs = Date.now();
    state.srcVideo = srcVideo;
    state.srcStream = srcStream;

    const drawFrame = () => {
      if (!state.active) return;
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, th.bgTop);
      bg.addColorStop(1, th.bgBot);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const padX = isPortrait ? 20 : 26;
      const topBar = isPortrait ? 104 : 52;
      const botBar = isPortrait ? 96 : 44;
      const vx = padX, vy = topBar, vw = W - padX * 2, vh = H - topBar - botBar;
      const cut = 16;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
      ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
      ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
      ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
      ctx.closePath();
      ctx.clip();

      const drawSrc = (srcVideo && srcVideo.readyState >= 2 && srcVideo.videoWidth > 0) ? srcVideo : findLargestCanvas();
      if (drawSrc) {
        const sw0 = drawSrc.videoWidth || drawSrc.width || vw;
        const sh0 = drawSrc.videoHeight || drawSrc.height || vh;
        const srcR = sw0 / Math.max(1, sh0);
        const dstR = vw / Math.max(1, vh);
        let sx = 0, sy = 0, sw = sw0, sh = sh0;
        if (srcR > dstR) { sw = sh0 * dstR; sx = (sw0 - sw) / 2; }
        else { sh = sw0 / dstR; sy = (sh0 - sh) / 2; }
        try { ctx.drawImage(drawSrc, sx, sy, sw, sh, vx, vy, vw, vh); } catch {}
      }
      ctx.restore();

      const rail = ctx.createLinearGradient(vx, vy, vx + vw, vy + vh);
      rail.addColorStop(0, th.accent);
      rail.addColorStop(0.5, th.bezel);
      rail.addColorStop(1, th.accent2);
      ctx.strokeStyle = rail;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
      ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
      ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
      ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
      ctx.closePath();
      ctx.stroke();

      const bLen = 24, o = 5;
      ctx.save();
      ctx.strokeStyle = th.accent;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(vx - o, vy + bLen); ctx.lineTo(vx - o, vy + cut - 2); ctx.lineTo(vx + cut - 2, vy - o); ctx.lineTo(vx + bLen, vy - o);
      ctx.moveTo(vx + vw - bLen, vy - o); ctx.lineTo(vx + vw - cut + 2, vy - o); ctx.lineTo(vx + vw + o, vy + cut - 2); ctx.lineTo(vx + vw + o, vy + bLen);
      ctx.moveTo(vx - o, vy + vh - bLen); ctx.lineTo(vx - o, vy + vh - cut + 2); ctx.lineTo(vx + cut - 2, vy + vh + o); ctx.lineTo(vx + bLen, vy + vh + o);
      ctx.moveTo(vx + vw - bLen, vy + vh + o); ctx.lineTo(vx + vw - cut + 2, vy + vh + o); ctx.lineTo(vx + vw + o, vy + vh - cut + 2); ctx.lineTo(vx + vw + o, vy + vh - bLen);
      ctx.stroke();
      ctx.restore();

      drawWordmark(ctx, vx + 4, isPortrait ? 20 : 14, isPortrait ? 0.34 : 0.3, th.accent, th.text);
      ctx.fillStyle = th.text;
      ctx.font = `800 ${isPortrait ? 15 : 13.5}px Inter, system-ui, sans-serif`;
      if (isPortrait) ctx.fillText(gameTitle, vx + 6, 72);
      else ctx.fillText(gameTitle, vx + 98, 32);

      const sec = Math.floor((Date.now() - state.startMs) / 1000);
      const tStr = `REC ${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
      ctx.font = "800 12px Inter, system-ui, sans-serif";
      const tw = ctx.measureText(tStr).width + 26;
      const bx = vx + vw - tw - 4, by = isPortrait ? 20 : 14;
      ctx.fillStyle = "rgba(255,59,92,0.22)";
      ctx.strokeStyle = "#ff3b5c";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(bx, by, tw, 24, 99);
      else ctx.rect(bx, by, tw, 24);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#ff3b5c";
      ctx.beginPath();
      ctx.arc(bx + 11, by + 12, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(tStr, bx + 20, by + 16);

      const footY = vy + vh + (isPortrait ? 44 : 28);
      ctx.fillStyle = th.accent;
      ctx.font = `700 ${isPortrait ? 13.5 : 12}px Inter, system-ui, sans-serif`;
      ctx.fillText(playerHandle, vx + 6, footY);
      const promo = "PLAY FREE ON PIXH GAMES STORE";
      ctx.fillStyle = "rgba(238,246,255,0.72)";
      ctx.font = "700 11px Inter, system-ui, sans-serif";
      ctx.fillText(promo, vx + vw - ctx.measureText(promo).width - 6, footY);

      state.rafId = requestAnimationFrame(drawFrame);
    };

    drawFrame();

    try {
      const outStream = comp.captureStream(30);
      const mime = ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const mr = mime ? new MediaRecorder(outStream, { mimeType: mime, videoBitsPerSecond: 2200000 }) : new MediaRecorder(outStream);
      mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) state.chunks.push(e.data); };
      mr.onstop = async () => {
        cleanupStreams();
        try {
          const blob = new Blob(state.chunks, { type: mime || "video/webm" });
          const buffer = await blob.arrayBuffer();
          post({
            type: "PIXH_REC_RESULT",
            gameId: game.id,
            title: game.title,
            mimeType: blob.type || "video/webm",
            sizeMb: (blob.size / (1024 * 1024)).toFixed(2),
            buffer
          }, [buffer]);
        } catch {
          post({ type: "PIXH_REC_ERROR", reason: "Failed to finalize recording." });
        }
      };
      state.recorder = mr;
      mr.start(250);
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
    if (d.type === "PIXH_REC_PING") post({ type: "PIXH_REC_BRIDGE_READY" });
    else if (d.type === "PIXH_REC_START") startRecording(d);
    else if (d.type === "PIXH_REC_STOP") stopRecording();
  });

  // Notify parent host that the recorder bridge is ready
  post({ type: "PIXH_REC_BRIDGE_READY" });
})();
