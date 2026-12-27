window.PIXH_CONFIG = {
  LIBRARY_URL: "https://pixh-game-hub.pixhstudio.workers.dev",
  STATS_API_URL: "https://pixh-push-api.pixhstudio.workers.dev",
  APP_BUILD: 4
};

const Plugins = window.Capacitor?.Plugins || {};
const systemLightQuery = window.matchMedia("(prefers-color-scheme: light)");
let storeData = null;
let playStats = { totalPlays: 0, games: {} };
let lastCatalogHash = "";
let activeTag = "All";
let searchQuery = "";
let isTagsDocked = false;
let backPressCount = 0;
let backTimer = null;
let edgeTimer = null;
let splashTimer = null;
let pendingDeepLinkGameId = "";

const el = (id) => document.getElementById(id);
const esc = (s = "") => { const d = document.createElement("div"); d.textContent = String(s); return d.innerHTML; };

function formatPlays(n = 0) {
  const num = Number(n || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(num);
}

function resolveMediaUrl(url = "") {
  const clean = String(url).trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  const full = `${window.PIXH_CONFIG.LIBRARY_URL}/${clean.replace(/^\/+/, "")}`;
  const v = storeData?.updatedAt;
  if (!v) return full;
  return `${full}${full.includes("?") ? "&" : "?"}v=${encodeURIComponent(v)}`;
}

function vibrate(ms = 12) {
  if (localStorage.getItem("pixh_haptics") !== "off" && navigator.vibrate) navigator.vibrate(ms);
}

function contrastInk(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return "#06131f";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.56 ? "#06131f" : "#ffffff";
}

function showGameSplash(durationMs = 3500) {
  const splash = el("game-splash");
  if (!splash) return;
  clearTimeout(splashTimer);
  splash.classList.remove("hidden", "visible", "playing");
  void splash.offsetWidth;
  splash.classList.add("visible", "playing");

  splashTimer = setTimeout(() => {
    splash.classList.remove("visible");
    splashTimer = setTimeout(() => {
      splash.classList.remove("playing");
      splash.classList.add("hidden");
    }, 280);
  }, durationMs);
}

function hideGameSplashImmediate() {
  const splash = el("game-splash");
  if (!splash) return;
  clearTimeout(splashTimer);
  splash.classList.remove("visible", "playing");
  splash.classList.add("hidden");
}

// Auto-follows phone system theme by default; user can override with Dark or Light
function applyMode(pref) {
  const choice = pref === "dark" || pref === "light" ? pref : "auto";
  localStorage.setItem("pixh_mode", choice);
  const resolved = choice === "auto" ? (systemLightQuery.matches ? "light" : "dark") : choice;
  document.documentElement.dataset.mode = resolved;
  el("mode-auto").classList.toggle("active", choice === "auto");
  el("mode-dark").classList.toggle("active", choice === "dark");
  el("mode-light").classList.toggle("active", choice === "light");
}

systemLightQuery.addEventListener("change", () => {
  if ((localStorage.getItem("pixh_mode") || "auto") === "auto") applyMode("auto");
});

// Apply live visual tweaks published from PIXH Admin Studio (no APK rebuild needed)
function applyLiveUi(ui) {
  if (!ui) return;
  const r = document.documentElement.style;
  if (ui.accent) {
    r.setProperty("--accent", ui.accent);
    r.setProperty("--accent-text", contrastInk(ui.accent));
  }
  if (ui.orb1) r.setProperty("--orb-1", ui.orb1);
  if (ui.orb2) r.setProperty("--orb-2", ui.orb2);
  if (ui.orb3) r.setProperty("--orb-3", ui.orb3);
  if (ui.glassAlpha != null) r.setProperty("--glass-alpha", String(ui.glassAlpha));
  if (ui.glassBlur != null) r.setProperty("--glass-blur", `${ui.glassBlur}px`);
  if (ui.playAlpha != null) r.setProperty("--play-alpha", `${ui.playAlpha}%`);
  if (ui.cardRadius != null) r.setProperty("--card-radius", `${ui.cardRadius}px`);
  if (ui.posterRatio) r.setProperty("--poster-ratio", ui.posterRatio);
  if (ui.heroDarkness != null) r.setProperty("--hero-darkness", String(ui.heroDarkness));
}

// Keep the sliding glass indicator synced with the active tag chip
function positionGlassSlider(animate = true) {
  const slider = el("glass-pill-slider");
  const track = el("filter-bar");
  const activeBtn = track?.querySelector(".chip.active");
  if (!slider || !activeBtn) return;

  if (!animate) slider.style.transition = "none";
  slider.style.width = `${activeBtn.offsetWidth}px`;
  slider.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
  if (!animate) {
    slider.getBoundingClientRect();
    slider.style.transition = "";
  }
}

// Scroll-docking topbar with 28px hysteresis dead-zone (zero bounce/oscillation)
function handleStoreScroll() {
  const hero = el("hero-banner");
  const topbar = el("store-topbar");
  const shell = el("filter-track-shell");
  const dockSlot = el("topbar-dock-slot");
  const heroHost = el("hero-filter-host");
  if (!topbar || !shell || !dockSlot || !heroHost) return;

  const heroH = hero && !hero.classList.contains("hidden") ? hero.offsetHeight : 0;
  const dockAt = Math.max(96, heroH + 18);
  const undockAt = Math.max(60, dockAt - 28);
  const y = window.scrollY || document.documentElement.scrollTop || 0;

  let nextDocked = isTagsDocked;
  if (!isTagsDocked && y >= dockAt) nextDocked = true;
  else if (isTagsDocked && y <= undockAt) nextDocked = false;

  if (nextDocked !== isTagsDocked) {
    isTagsDocked = nextDocked;
    const prevScrollLeft = shell.scrollLeft;
    topbar.classList.toggle("is-scrolled", nextDocked);
    (nextDocked ? dockSlot : heroHost).appendChild(shell);
    shell.scrollLeft = prevScrollLeft;
    requestAnimationFrame(() => positionGlassSlider(false));
  }
}

function tryOpenPendingGame() {
  if (!pendingDeepLinkGameId || !storeData?.games) return;
  const target = storeData.games.find((g) => g.id === pendingDeepLinkGameId && g.status === "live" && g.path);
  if (target) {
    pendingDeepLinkGameId = "";
    openGame(target);
  }
}

async function loadPlayStats() {
  try {
    const res = await fetch(`${window.PIXH_CONFIG.STATS_API_URL}/stats?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok) {
      playStats = { totalPlays: Number(data.totalPlays || 0), games: data.games || {} };
      if (storeData) renderGames();
    }
  } catch {}
}

function trackGamePlay(gameId) {
  if (!gameId) return;
  playStats.games[gameId] = Number(playStats.games[gameId] || 0) + 1;
  playStats.totalPlays = Number(playStats.totalPlays || 0) + 1;
  renderGames();
  fetch(`${window.PIXH_CONFIG.STATS_API_URL}/play`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameId })
  }).catch(() => {});
}

function applyCatalog(data) {
  storeData = data;
  window.PIXH_DATA = data;
  localStorage.setItem("pixh_cached_catalog", JSON.stringify(data));
  el("store-title").textContent = data.store?.name || "PIXH GAMES STORE";
  if (el("store-subtitle") && data.store?.subtitle !== undefined) {
    el("store-subtitle").textContent = data.store.subtitle;
  }
  applyLiveUi(data.store?.ui);
  checkAutoUpdate();
  renderHero();
  renderFilters();
  renderGames();
  tryOpenPendingGame();
}

async function loadCatalog(force = false) {
  try {
    const res = await fetch(`${window.PIXH_CONFIG.LIBRARY_URL}/games.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("Fetch failed");
    const fresh = await res.json();
    const freshHash = JSON.stringify(fresh);
    if (force || freshHash !== lastCatalogHash) {
      lastCatalogHash = freshHash;
      applyCatalog(fresh);
    }
  } catch {
    if (!storeData) {
      const cached = JSON.parse(localStorage.getItem("pixh_cached_catalog") || "null");
      if (cached) {
        lastCatalogHash = JSON.stringify(cached);
        applyCatalog(cached);
      } else {
        el("empty-state").textContent = "Connect to the internet once to load PIXH GAME STORE.";
        el("empty-state").classList.remove("hidden");
      }
    }
  }
}

function checkAutoUpdate() {
  const latest = Number(storeData?.latestBuild || 1);
  const dismissed = Number(sessionStorage.getItem("pixh_dismissed_build") || 0);
  const shouldShow = latest > window.PIXH_CONFIG.APP_BUILD && dismissed !== latest;
  el("update-popup").classList.toggle("hidden", !shouldShow);
  if (shouldShow && storeData?.apkUrl) {
    el("update-msg").textContent = `Build v${latest} is ready to download.`;
    el("update-link").href = storeData.apkUrl;
  }
}

function renderHero() {
  const b = storeData.store?.banner;
  const hero = el("hero-banner");
  if (!b || !b.title) {
    hero.classList.add("hidden");
    return;
  }
  hero.classList.remove("hidden");
  el("hero-badge").textContent = b.badge || "FEATURED";
  el("hero-title").textContent = b.title;
  el("hero-sub").textContent = b.subtitle || "";
  el("hero-play").textContent = b.cta || "Play Now";

  const imgUrl = resolveMediaUrl(b.imageUrl);
  const darkness = Number(storeData.store?.ui?.heroDarkness ?? 0.32);
  if (imgUrl) {
    const topAlpha = Math.min(0.85, darkness + 0.1).toFixed(2);
    const botAlpha = Math.min(0.9, darkness + 0.2).toFixed(2);
    hero.style.backgroundImage = `linear-gradient(135deg, rgba(9,12,22,${topAlpha}), rgba(9,12,22,${botAlpha})), url("${imgUrl}")`;
    hero.style.color = "#f8fafc";
  } else {
    hero.style.backgroundImage = "";
    hero.style.color = "";
  }

  el("hero-play").onclick = () => {
    const target = (storeData.games || []).find((g) => g.id === b.gameId);
    if (target && target.status === "live") openGame(target);
  };
}

function renderFilters() {
  const tagSet = new Set(["All"]);
  (storeData.games || []).forEach((g) => (g.tags || []).forEach((t) => tagSet.add(t)));
  if (!tagSet.has(activeTag)) activeTag = "All";

  const bar = el("filter-bar");
  const slider = el("glass-pill-slider");
  bar.querySelectorAll(".chip").forEach((n) => n.remove());

  tagSet.forEach((tag) => {
    const btn = document.createElement("button");
    btn.className = `chip${tag === activeTag ? " active" : ""}`;
    btn.textContent = tag;
    btn.onclick = () => {
      if (activeTag === tag) return;
      vibrate(8);
      activeTag = tag;
      el("grid-heading").textContent = tag === "All" ? "All Games" : `${tag} Games`;
      bar.querySelectorAll(".chip").forEach((c) => {
        c.classList.toggle("active", c.textContent === activeTag);
      });
      positionGlassSlider(true);
      btn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      renderGames();
    };
    bar.appendChild(btn);
  });

  if (slider && !slider.parentElement) bar.prepend(slider);
  requestAnimationFrame(() => positionGlassSlider(false));
}

function renderGames() {
  const q = searchQuery.trim().toLowerCase();
  const list = (storeData.games || []).filter((g) => {
    const matchTag = activeTag === "All" || (g.tags || []).includes(activeTag);
    const matchSearch = !q || g.title.toLowerCase().includes(q) || (g.desc || "").toLowerCase().includes(q) || (g.tags || []).join(" ").toLowerCase().includes(q);
    return matchTag && matchSearch;
  });

  // Identify #1 most played live game
  let topGameId = "";
  let topPlays = 0;
  (storeData.games || []).forEach((g) => {
    const c = Number(playStats.games?.[g.id] || 0);
    if (g.status === "live" && c > topPlays) {
      topPlays = c;
      topGameId = g.id;
    }
  });

  const grid = el("game-grid");
  grid.innerHTML = "";
  if (el("game-count")) el("game-count").textContent = "";
  el("empty-state").classList.toggle("hidden", list.length > 0);

  const badgeLabels = {
    new: "NEW",
    upcoming: "UPCOMING",
    updated: "RECENTLY UPDATED"
  };

  list.forEach((game) => {
    const isLive = game.status === "live" && !!game.path;
    const plays = Number(playStats.games?.[game.id] || 0);
    const card = document.createElement("article");
    card.className = `card glass${isLive ? "" : " soon"}`;

    const bannerUrl = resolveMediaUrl(game.banner);
    const iconVal = game.icon || game.emoji || "🎮";
    const isIconUrl = /^https?:\/\/|^games\//i.test(iconVal);
    const posterHtml = bannerUrl
      ? `<img class="card-poster-img" src="${esc(bannerUrl)}" alt="${esc(game.title)}" loading="lazy" />`
      : `<div class="card-poster-fallback">${isIconUrl ? `<img src="${esc(resolveMediaUrl(iconVal))}" alt="" />` : esc(iconVal)}</div>`;

    const badgeType = game.badge ?? (game.new ? "new" : "");
    let badgeHtml = badgeLabels[badgeType]
      ? `<span class="badge-new badge-type-${badgeType}">${badgeLabels[badgeType]}</span>`
      : "";
    if (!badgeHtml && isLive && game.id === topGameId && topPlays > 0) {
      badgeHtml = `<span class="badge-new badge-type-new">🔥 MOST PLAYED</span>`;
    }

const tagsHtml = (game.tags || []).slice(0, 3).map((t) => `<span class="tag">${esc(t)}</span>`).join("");

    const cardPb = Number(localStorage.getItem(`pixh_pb_${game.id}`) || 0);
    const cardRk = Number(localStorage.getItem(`pixh_rank_${game.id}`) || 0);
    const pbPillHtml = isLive && (cardPb > 0 || cardRk > 0)
      ? `<span class="card-pb-badge">🏆 ${cardRk > 0 ? `<b>#${cardRk}</b> · ` : ""}PB ${cardPb.toLocaleString()}</span>`
      : "";

    card.innerHTML = `
      <div class="card-poster">
        ${posterHtml}
        ${badgeHtml}
        ${pbPillHtml}
      </div>
      <div class="card-body">
        <h4>${esc(game.title)}</h4>
        <div class="tags">${tagsHtml}</div>
        <button type="button" class="card-play-btn${isLive ? "" : " soon-btn"}"${isLive ? "" : " disabled"}>
          ${isLive ? "▶ Play" : "Coming Soon"}
        </button>
      </div>
    `;
    card.onclick = () => {
      vibrate(14);
      openGameDetail(game);
    };
    grid.appendChild(card);
  });
}

async function openGame(game) {
  window.__pixhActiveGameId = game.id;
  window.__pixhLastPlayedGame = game;
  trackGamePlay(game.id);
  recordMissionRound(game.id);
  showGameSplash(3500);
  const v = storeData?.updatedAt || Date.now();
  const sep = String(game.path).includes("?") ? "&" : "?";
  el("game-frame").src = `${window.PIXH_CONFIG.LIBRARY_URL}/${game.path}${sep}v=${encodeURIComponent(v)}`;
  el("player").classList.remove("hidden");
  resetEdgeExit();
  try { if (typeof pixhRecOnGameOpen === "function") pixhRecOnGameOpen(game); } catch {}
  try {
    await Plugins.StatusBar?.hide();
    if (game.orientation && game.orientation !== "auto") {
      await Plugins.ScreenOrientation?.lock({ orientation: game.orientation });
    }
  } catch {}
}

function showClosingGameCurtain(isRecording) {
  let c = el("pixh-close-curtain");
  if (!c) {
    c = document.createElement("div");
    c.id = "pixh-close-curtain";
    c.className = "pixh-close-curtain hidden";
    c.innerHTML = `
      <div class="pixh-close-curtain-card">
        <svg class="pixh-close-mark" viewBox="0 0 268 72" fill="currentColor" aria-hidden="true">
          <path d="M 0 0 H 40 A 22 22 0 0 1 40 44 H 12 V 72 H 0 V 32 H 40 A 10 10 0 0 0 40 12 H 0 Z"/>
          <rect x="84" y="0" width="12" height="72"/>
          <path d="M 118 0 H 133 L 184 72 H 169 Z"/>
          <path d="M 118 72 H 133 L 154 42 L 146.5 31.5 Z"/>
          <path d="M 169 0 H 184 L 164 28 L 156.5 17.5 Z"/>
          <rect x="206" y="0" width="12" height="72"/>
          <rect x="256" y="0" width="12" height="72"/>
          <rect x="206" y="30" width="62" height="12"/>
        </svg>
        <div class="pixh-close-curtain-lbl" id="pixh-close-curtain-lbl">Returning to game...</div>
        <div class="pixh-close-curtain-bar"><span></span></div>
      </div>
    `;
    document.body.appendChild(c);
  }
  const lbl = el("pixh-close-curtain-lbl");
  if (lbl) lbl.textContent = isRecording ? "Saving highlight..." : "Returning to game...";
  clearTimeout(window.__pixhCurtainTimer);
  c.classList.remove("hidden", "is-out");
  // Force instant single-frame GPU fade-in so Back feels 0ms latency
  void c.offsetWidth;
  c.classList.add("is-in");
}

function hideClosingGameCurtain() {
  const c = el("pixh-close-curtain");
  if (!c || c.classList.contains("hidden")) return;
  c.classList.remove("is-in");
  c.classList.add("is-out");
  clearTimeout(window.__pixhCurtainTimer);
  window.__pixhCurtainTimer = setTimeout(() => {
    c.classList.remove("is-out");
    c.classList.add("hidden");
  }, 210);
}

async function closeGame() {
  if (window.__pixhClosingGame) return;
  window.__pixhClosingGame = true;

  const returnGame = window.__pixhLastPlayedGame || (storeData?.games || []).find((g) => g.id === window.__pixhActiveGameId);
  const wasRecording = Boolean(typeof pixhRecState !== "undefined" && pixhRecState.active);

  // Phase 1 (0ms): Instantly cover screen with lightweight GPU closing window animation
  showClosingGameCurtain(wasRecording);
  el("back-toast")?.classList.add("hidden");
  hideGameSplashImmediate();
  hideGameOverShareToast();
  resetEdgeExit();

  // Phase 2 (Behind curtain): Finalize recording while iframe is still alive
  let finalizedClip = null;
  try {
    if (typeof pixhRecOnGameClose === "function") {
      finalizedClip = await pixhRecOnGameClose();
    }
  } catch {}

  window.__pixhActiveGameId = "";

  // Paint Game Detail Page INSTANTLY behind the curtain BEFORE hiding #player (zero Home Screen flash!)
  try {
    if (returnGame) openGameDetail(returnGame, { instant: true });
  } catch {}

  // Now tear down #player & game iframe silently behind the curtain
  el("player").classList.add("hidden");
  el("game-frame").src = "about:blank";

  try {
    await Plugins.StatusBar?.hide();
    await Plugins.ScreenOrientation?.unlock();
  } catch {}

  // Brief settle so orientation unlock finishes behind the curtain
  await new Promise((r) => setTimeout(r, wasRecording ? 120 : 180));

  // Phase 3: Smoothly reveal the already-painted Game Detail Page
  hideClosingGameCurtain();
  window.__pixhClosingGame = false;

  // Open centered Highlight Popup Card smoothly after curtain clears
  if (finalizedClip || window.__pixhSessionRecordHit) {
    setTimeout(() => {
      try { checkAndShowPostQuitPopup(finalizedClip); } catch {}
    }, 140);
  }
}

function resetEdgeExit() {
  const btn = el("edge-exit");
  btn.classList.remove("expanded");
  btn.textContent = "‹";
  clearTimeout(edgeTimer);
}

el("edge-exit").onclick = () => {
  const btn = el("edge-exit");
  if (btn.classList.contains("expanded")) {
    closeGame();
  } else {
    btn.classList.add("expanded");
    btn.textContent = "✕ Store";
    clearTimeout(edgeTimer);
    edgeTimer = setTimeout(resetEdgeExit, 3000);
  }
};

// UI Events
el("search-toggle").onclick = () => {
  el("search-bar").classList.toggle("hidden");
  if (!el("search-bar").classList.contains("hidden")) el("search-input").focus();
};
el("search-input").oninput = (e) => { searchQuery = e.target.value; renderGames(); };
el("settings-btn").onclick = () => el("settings-modal").classList.remove("hidden");
el("close-settings").onclick = () => el("settings-modal").classList.add("hidden");
el("mode-auto").onclick = () => { vibrate(8); applyMode("auto"); };
el("mode-dark").onclick = () => { vibrate(8); applyMode("dark"); };
el("mode-light").onclick = () => { vibrate(8); applyMode("light"); };
el("haptics-toggle").checked = localStorage.getItem("pixh_haptics") !== "off";
el("haptics-toggle").onchange = (e) => localStorage.setItem("pixh_haptics", e.target.checked ? "on" : "off");
el("dismiss-update").onclick = () => {
  sessionStorage.setItem("pixh_dismissed_build", String(storeData?.latestBuild || 0));
  el("update-popup").classList.add("hidden");
};

window.addEventListener("scroll", handleStoreScroll, { passive: true });
window.addEventListener("resize", () => {
  handleStoreScroll();
  positionGlassSlider(false);
});
window.addEventListener("orientationchange", () => {
  setTimeout(() => {
    handleStoreScroll();
    positionGlassSlider(false);
  }, 220);
});

Plugins.App?.addListener("backButton", () => {
  if (!el("player").classList.contains("hidden")) {
    backPressCount++;
    if (backPressCount >= 2) {
      backPressCount = 0;
      clearTimeout(backTimer);
      closeGame();
    } else {
      el("back-toast").classList.remove("hidden");
      clearTimeout(backTimer);
      backTimer = setTimeout(() => {
        backPressCount = 0;
        el("back-toast").classList.add("hidden");
      }, 2000);
    }
  } else if (el("pixh-quit-popup") && !el("pixh-quit-popup").classList.contains("hidden")) {
    closePostQuitPopup();
  } else if (el("pixh-game-detail-page") && !el("pixh-game-detail-page").classList.contains("hidden")) {
    closeGameDetail();
  } else if (el("leaderboard-modal") && !el("leaderboard-modal").classList.contains("hidden")) {
    el("leaderboard-modal").classList.add("hidden");
  } else if (!el("settings-modal").classList.contains("hidden")) {
    el("settings-modal").classList.add("hidden");
  } else {
    Plugins.App.exitApp();
  }
});

// Automatic silent refresh for minor updates, Android app resume & play counts
Plugins.App?.addListener("appStateChange", ({ isActive }) => {
  if (isActive) {
    loadCatalog(false);
    loadPlayStats();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    loadCatalog(false);
    loadPlayStats();
  }
});
setInterval(() => {
  if (document.visibilityState === "visible" && el("player").classList.contains("hidden")) {
    loadCatalog(false);
    loadPlayStats();
  }
}, 45000);

async function initPushNotifications() {
  const Push = Plugins.PushNotifications;
  const FCM = Plugins.FCM;
  if (!Push) return;

  try {
    await Push.createChannel?.({
      id: "pixh_default",
      name: "PIXH Game Updates",
      description: "New games, events & studio drops",
      importance: 5,
      visibility: 1,
      sound: "default",
      vibration: true
    });

    let perm = await Push.checkPermissions();
    if (perm.receive === "prompt") {
      perm = await Push.requestPermissions();
    }
    if (perm.receive !== "granted") return;

    await Push.addListener("registration", async () => {
      try {
        await FCM?.subscribeTo({ topic: "pixh_all" });
      } catch {}
    });

    await Push.addListener("pushNotificationActionPerformed", (action) => {
      const gameId = action?.notification?.data?.gameId;
      if (gameId) {
        pendingDeepLinkGameId = String(gameId);
        tryOpenPendingGame();
      }
    });

    await Push.register();
  } catch {}
}


// === GLOBAL TOP 50 LEADERBOARD, PROFILE PHOTO & GAME SCORE BRIDGE ===
const LB_AVATAR_COLORS = ["#0ea5e9", "#6366f1", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#14b8a6"];
const LB_CROWN_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"/></svg>`;
const LB_CAM_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="11" height="11" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`;
const LB_TROPHY_EMPTY_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="38" height="38" aria-hidden="true"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`;
let lbActiveGameId = "";

function lbQuery(id, fallbackSelector) {
  const modal = el("leaderboard-modal");
  return el(id) || (modal ? modal.querySelector(fallbackSelector) : null);
}

function getPixhPlayerId() {
  let id = localStorage.getItem("pixh_player_id");
  if (!id) {
    id = "px_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
    localStorage.setItem("pixh_player_id", id);
  }
  return id;
}

function getPixhPlayerName() {
  let name = (localStorage.getItem("pixh_player_name") || "").trim();
  if (!name) {
    name = "Player_" + getPixhPlayerId().slice(-4).toUpperCase();
    localStorage.setItem("pixh_player_name", name);
  }
  return name;
}

function getPixhPlayerAvatar() {
  const raw = localStorage.getItem("pixh_player_avatar") || "";
  return /^data:image\/(jpeg|webp|png);base64,/i.test(raw) ? raw : "";
}

function isSafeAvatar(url = "") {
  return typeof url === "string" && /^data:image\/(jpeg|webp|png);base64,/i.test(url) && url.length <= 14000;
}

function lbInitials(name = "") {
  return String(name).replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "PX";
}

function lbAvatarInner(name, avatarUrl) {
  if (isSafeAvatar(avatarUrl)) {
    return `<img class="lb-avatar-img" src="${avatarUrl}" alt="" />`;
  }
  return esc(lbInitials(name));
}

function compressAvatarFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image"));
      img.onload = () => {
        const size = 72;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function ensureLbAvatarPicker() {
  const myRankEl = lbQuery("lb-my-rank", "#my-rank, .lb-my-rank, [id*='my-rank']");
  if (!myRankEl) return;
  let btn = el("lb-my-avatar-btn");
  let input = el("lb-avatar-input");

  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.id = "lb-my-avatar-btn";
    btn.className = "lb-my-avatar-btn";
    btn.title = "Change profile photo";
    myRankEl.insertAdjacentElement("afterend", btn);

    input = document.createElement("input");
    input.type = "file";
    input.id = "lb-avatar-input";
    input.accept = "image/*";
    input.style.display = "none";
    document.body.appendChild(input);

    btn.onclick = () => {
      vibrate(8);
      input.value = "";
      input.click();
    };

    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressAvatarFile(file);
        localStorage.setItem("pixh_player_avatar", dataUrl);
        updateMyAvatarButton();
        if (lbActiveGameId) loadLeaderboard(lbActiveGameId);
      } catch {}
    };
  }
  updateMyAvatarButton();
}

function updateMyAvatarButton() {
  const btn = el("lb-my-avatar-btn");
  if (!btn) return;
  const avatar = getPixhPlayerAvatar();
  const name = getPixhPlayerName();
  btn.innerHTML = `${lbAvatarInner(name, avatar)}<span class="lb-my-avatar-cam">${LB_CAM_SVG}</span>`;
}

function renderLbTabs() {
  const wrap = lbQuery("lb-game-tabs", ".lb-game-tabs, [id*='game-tabs']");
  if (!wrap) return;
  const liveGames = (storeData?.games || []).filter((g) => g.status === "live");
  if (!liveGames.length) {
    wrap.innerHTML = "";
    return;
  }
  if (!liveGames.some((g) => g.id === lbActiveGameId)) {
    lbActiveGameId = liveGames[0].id;
  }
  wrap.innerHTML = "";
  liveGames.forEach((g) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lb-tab lb-tab-btn" + (g.id === lbActiveGameId ? " active" : "");
    btn.textContent = g.title;
    btn.onclick = () => {
      if (lbActiveGameId === g.id) return;
      vibrate(8);
      lbActiveGameId = g.id;
      renderLbTabs();
      loadLeaderboard(lbActiveGameId);
    };
    wrap.appendChild(btn);
  });
}

async function loadLeaderboard(gameId) {
  const podiumEl = lbQuery("lb-podium", ".lb-podium, [id*='podium']");
  const listEl = lbQuery("lb-list", ".lb-list, .lb-rank-list, [id*='rank-list'], [id*='lb-list']");
  const myNameEl = lbQuery("lb-my-name", "#lb-my-tag, .lb-my-name, [id*='my-name'], [id*='my-tag']");
  if (myNameEl) myNameEl.textContent = getPixhPlayerName();
  ensureLbAvatarPicker();
  if (!gameId) return;

  if (podiumEl) podiumEl.innerHTML = `<div class="lb-loading">Loading rankings...</div>`;
  if (listEl) listEl.innerHTML = "";

  try {
    const res = await fetch(
      `${window.PIXH_CONFIG.STATS_API_URL}/leaderboard?gameId=${encodeURIComponent(gameId)}&t=${Date.now()}`,
      { cache: "no-store" }
    );
    const data = await res.json();
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    renderLeaderboard(entries);
  } catch {
    if (podiumEl) {
      podiumEl.innerHTML = `<div class="lb-empty">${LB_TROPHY_EMPTY_SVG}<strong>Couldn't load rankings</strong><span>Check your connection and try again.</span></div>`;
    }
  }
}

function renderLeaderboard(entries) {
  const podiumEl = lbQuery("lb-podium", ".lb-podium, [id*='podium']");
  const listEl = lbQuery("lb-list", ".lb-list, .lb-rank-list, [id*='rank-list'], [id*='lb-list']");
  const myRankEl = lbQuery("lb-my-rank", "#my-rank, .lb-my-rank, [id*='my-rank']");
  const myNameEl = lbQuery("lb-my-name", "#lb-my-tag, .lb-my-name, [id*='my-name'], [id*='my-tag']");
  const myScoreEl = lbQuery("lb-my-score", "#my-score, .lb-my-score, [id*='my-score']");
  const myId = getPixhPlayerId();
  const myName = getPixhPlayerName();
  const myAvatar = getPixhPlayerAvatar();

  if (myNameEl) myNameEl.innerHTML = `${esc(myName)} ${renderStreakBadgeHtml(getActiveStreakDays(), true)}`;
  ensureLbAvatarPicker();

  if (!entries.length) {
    if (podiumEl) {
      podiumEl.innerHTML = `<div class="lb-empty">${LB_TROPHY_EMPTY_SVG}<strong>No scores yet</strong><span>Play a round to claim #1 on the global board!</span></div>`;
    }
    if (listEl) listEl.innerHTML = "";
    if (myRankEl) myRankEl.textContent = "#—";
    if (myScoreEl) myScoreEl.textContent = "0";
    return;
  }

  const podSpec = [
    { idx: 1, cls: "second", rank: 2 },
    { idx: 0, cls: "first", rank: 1 },
    { idx: 2, cls: "third", rank: 3 }
  ];

  if (podiumEl) {
    podiumEl.innerHTML = podSpec.map(({ idx, cls, rank }) => {
      const item = entries[idx];
      if (!item) return `<div class="lb-pod ${cls}"><div class="lb-pod-name">—</div></div>`;
      const avatarSrc = item.avatar || (item.playerId === myId ? myAvatar : "");
      return `
        <div class="lb-pod ${cls}">
          ${rank === 1 ? `<div class="lb-crown">${LB_CROWN_SVG}</div>` : ""}
          <div class="lb-avatar-wrap">
            <div class="lb-avatar">${lbAvatarInner(item.name, avatarSrc)}</div>
            <span class="lb-rank-dot">${rank}</span>
          </div>
          <div class="lb-pod-name">${esc(item.name)}</div>
          ${renderStreakBadgeHtml(item.playerId === myId ? getActiveStreakDays() : Number(item.streakDays || 0), true)}
          <div class="lb-pod-score">${Number(item.score || 0).toLocaleString()}</div>
        </div>`;
    }).join("");
  }

  if (listEl) {
    listEl.innerHTML = entries.slice(3).map((item, i) => {
      const isMe = item.playerId === myId;
      const col = LB_AVATAR_COLORS[i % LB_AVATAR_COLORS.length];
      const avatarSrc = item.avatar || (isMe ? myAvatar : "");
      return `
        <div class="lb-row${isMe ? " is-me" : ""}">
          <span class="lb-row-rank">${i + 4}</span>
          <span class="lb-row-avatar" style="background:${col};">${lbAvatarInner(item.name, avatarSrc)}</span>
          <div class="lb-row-info">
            <span class="lb-row-name">${esc(item.name)}</span>
            ${renderStreakBadgeHtml(isMe ? getActiveStreakDays() : Number(item.streakDays || 0), true)}
            ${isMe ? `<span class="lb-you-tag">YOU</span>` : ""}
          </div>
          <span class="lb-row-score">${Number(item.score || 0).toLocaleString()}</span>
        </div>`;
    }).join("");
  }

  const myIdx = entries.findIndex((x) => x.playerId === myId);
  const me = entries[myIdx];
  lbCurrentMyRank = myIdx >= 0 ? myIdx + 1 : 0;
  lbCurrentMyScore = me ? Number(me.score || 0) : Number(localStorage.getItem(`pixh_pb_${lbActiveGameId}`) || 0);
  if (myRankEl) myRankEl.textContent = myIdx >= 0 ? `#${myIdx + 1}` : "#—";
  if (myScoreEl) myScoreEl.textContent = me ? Number(me.score || 0).toLocaleString() : "0";
  ensureLbShareButton();
}

async function submitGameScore(gameId, rawScore) {
  const score = Math.floor(Number(rawScore));
  if (!gameId || !Number.isFinite(score) || score <= 0) return;

  const pbKey = `pixh_pb_${gameId}`;
  const rankKey = `pixh_rank_${gameId}`;
  const prevBest = Number(localStorage.getItem(pbKey) || 0);
  const prevRank = Number(localStorage.getItem(rankKey) || 0);
  const isNewBest = score > prevBest;
  if (isNewBest) {
    localStorage.setItem(pbKey, String(score));
    const gObj = (storeData?.games || []).find((x) => x.id === gameId);
    window.__pixhSessionRecordHit = { gameId, title: gObj?.title || gameId, score };
  }

  let newRank = prevRank;
  let climbed = false;
  try {
    const res = await fetch(`${window.PIXH_CONFIG.STATS_API_URL}/score`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        gameId,
        playerId: getPixhPlayerId(),
        name: getPixhPlayerName(),
        avatar: getPixhPlayerAvatar(),
        streakDays: getActiveStreakDays(),
        score
      })
    });
    const data = await res.json();
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    if (data?.ok && entries.length) {
      const myId = getPixhPlayerId();
      const idx = entries.findIndex((x) => x.playerId === myId);
      if (idx >= 0) {
        newRank = idx + 1;
        climbed = prevRank === 0 || newRank < prevRank;
        localStorage.setItem(rankKey, String(newRank));
      }
      if (lbActiveGameId === gameId && el("leaderboard-modal") && !el("leaderboard-modal").classList.contains("hidden")) {
        renderLeaderboard(entries);
      }
    }
  } catch {}

  updateMissionsFromGameOver(gameId, score, newRank, prevRank);
  if (climbed || isNewBest) {
    showGameOverShareToast({
      gameId,
      score: Math.max(score, prevBest),
      rank: newRank,
      prevRank,
      climbed,
      isNewBest
    });
  }
}

window.addEventListener("message", (event) => {
  const msg = event?.data;
  if (!msg || msg.type !== "PIXH_SCORE") return;
  const targetGameId = msg.gameId || window.__pixhActiveGameId;
  if (targetGameId) submitGameScore(targetGameId, msg.score);
});

el("lb-btn")?.addEventListener("click", () => {
  vibrate(10);
  openFullscreenLeaderboard();
});

lbQuery("close-lb", "#lb-close, .lb-close, [id*='close']")?.addEventListener("click", () => {
  el("leaderboard-modal")?.classList.add("hidden");
});

el("leaderboard-modal")?.addEventListener("click", (e) => {
  if (e.target === el("leaderboard-modal")) {
    el("leaderboard-modal").classList.add("hidden");
  }
});

lbQuery("lb-edit-name", "#lb-edit-tag, #btn-edit-tag, [id*='edit']")?.addEventListener("click", () => {
  const current = getPixhPlayerName();
  const next = prompt("Enter your Gamer Tag (max 16 characters):", current);
  if (next === null) return;
  const cleaned = next.trim().slice(0, 16);
  if (!cleaned) return;
  localStorage.setItem("pixh_player_name", cleaned);
  const myNameEl = lbQuery("lb-my-name", "#lb-my-tag, .lb-my-name, [id*='my-name'], [id*='my-tag']");
  if (myNameEl) myNameEl.textContent = cleaned;
  updateMyAvatarButton();
});


// === Bulletproof Shareable Rank Card Engine + Game-Over Milestone Toast ===
let lbCurrentMyRank = 0;
let lbCurrentMyScore = 0;
let milestoneToastTimer = null;
let shareCardState = { gameId: "", rank: 0, score: 0, style: "story" };

const SHARE_ICON_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;

function ensureLbShareButton() {
  const editBtn = lbQuery("lb-edit-name", "#lb-edit-tag, #btn-edit-tag, [id*='edit']");
  const dock = editBtn?.parentElement || lbQuery("lb-my-dock", ".lb-my-dock, .lb-me-bar");
  if (!dock) return;
  let btn = document.getElementById("lb-share-rank-btn");
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "lb-share-rank-btn";
    btn.type = "button";
    btn.className = "lb-share-btn";
    btn.innerHTML = `${SHARE_ICON_SVG}<span>Share</span>`;
    btn.addEventListener("click", () => {
      vibrate(12);
      openRankShareModal({
        gameId: lbActiveGameId,
        rank: lbCurrentMyRank,
        score: lbCurrentMyScore
      });
    });
    dock.appendChild(btn);
  }
  btn.disabled = lbCurrentMyScore <= 0 && lbCurrentMyRank <= 0;
  btn.style.opacity = btn.disabled ? "0.5" : "1";
}

function hideGameOverShareToast() {
  clearTimeout(milestoneToastTimer);
  const t = document.getElementById("pixh-milestone-toast");
  if (t) t.remove();
}

function showGameOverShareToast({ gameId, score, rank, prevRank, climbed, isNewBest }) {
  hideGameOverShareToast();
  const game = (storeData?.games || []).find((g) => g.id === gameId);
  const title = game?.title || "PIXH Game";
  const badge = climbed
    ? (prevRank > 0 ? `RANK UP · #${prevRank} → #${rank}` : `TOP 50 · #${rank}`)
    : "NEW HIGH SCORE";
  const headline = climbed ? "You climbed the Leaderboard!" : "Beat your Personal Best!";

  const toast = document.createElement("div");
  toast.id = "pixh-milestone-toast";
  toast.className = "pixh-milestone-toast";
  toast.innerHTML = `
    <div class="pixh-mt-info">
      <span class="pixh-mt-badge">${esc(badge)}</span>
      <div class="pixh-mt-title">${esc(headline)}</div>
      <div class="pixh-mt-sub">${Number(score || 0).toLocaleString()} pts in ${esc(title)}</div>
    </div>
    <div class="pixh-mt-btns">
      <button type="button" class="pixh-mt-share">${SHARE_ICON_SVG}<span>Share</span></button>
      <button type="button" class="pixh-mt-close" aria-label="Dismiss">✕</button>
    </div>
  `;
  toast.querySelector(".pixh-mt-share").onclick = () => {
    vibrate(12);
    hideGameOverShareToast();
    openRankShareModal({ gameId, rank, score });
  };
  toast.querySelector(".pixh-mt-close").onclick = hideGameOverShareToast;
  document.body.appendChild(toast);
  milestoneToastTimer = setTimeout(hideGameOverShareToast, 8500);
}

const BUILTIN_CHARACTER_SPRITES = {
  penguin: "data:image/webp;base64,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",
  aura: "data:image/webp;base64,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"
};

function loadCorsSafeImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const finish = (img) => resolve(img);
    const img = new Image();
    const isData = String(url).startsWith("data:") || String(url).startsWith("blob:");
    if (!isData) img.crossOrigin = "anonymous";
    img.onload = () => finish(img);
    img.onerror = async () => {
      if (isData) return finish(null);
      try {
        const r = await fetch(url, { mode: "cors" });
        if (!r.ok) return finish(null);
        const blobUrl = URL.createObjectURL(await r.blob());
        const i2 = new Image();
        i2.onload = () => { URL.revokeObjectURL(blobUrl); finish(i2); };
        i2.onerror = () => { URL.revokeObjectURL(blobUrl); finish(null); };
        i2.src = blobUrl;
      } catch {
        finish(null);
      }
    };
    img.src = url;
  });
}

function contrastInkRgb(rgb) {
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return lum > 0.58 ? "#090c16" : "#ffffff";
}

function sampleBannerPalette(img) {
  const fallback = {
    rgbDom: "rgb(14,165,233)",
    rgbVib: "rgb(56,189,248)",
    vibInk: "#090c16",
    rgbDeep: "rgb(9,18,36)",
    rgbMid: "rgb(15,38,72)",
    rgbBright: "rgb(125,211,252)",
    orbDom: "rgba(14,165,233,0.68)",
    orbVib: "rgba(56,189,248,0.62)",
    orbAvg: "rgba(99,102,241,0.48)"
  };
  if (!img) return fallback;
  try {
    const sc = document.createElement("canvas");
    sc.width = 36;
    sc.height = 20;
    const sctx = sc.getContext("2d");
    sctx.drawImage(img, 0, 0, 36, 20);
    const data = sctx.getImageData(0, 0, 36, 20).data;

    const buckets = new Map();
    let bestVib = [56, 189, 248];
    let bestVibScore = -1;
    let avgR = 0, avgG = 0, avgB = 0, count = 0;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 40) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      avgR += r; avgG += g; avgB += b; count++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      const qr = (r >> 4) << 4, qg = (g >> 4) << 4, qb = (b >> 4) << 4;
      const key = `${qr},${qg},${qb}`;
      buckets.set(key, (buckets.get(key) || 0) + (1 + sat * 1.5));

      if (lum > 0.2 && lum < 0.86) {
        const vScore = sat * sat * (1 - Math.abs(lum - 0.55));
        if (vScore > bestVibScore) { bestVibScore = vScore; bestVib = [r, g, b]; }
      }
    }
    if (!count) return fallback;

    let domKey = "30,41,59", domW = -1;
    for (const [k, w] of buckets.entries()) {
      if (w > domW) { domW = w; domKey = k; }
    }
    const dom = domKey.split(",").map(Number);
    const avg = [Math.round(avgR / count), Math.round(avgG / count), Math.round(avgB / count)];
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
    const rgb = (a) => `rgb(${a[0]},${a[1]},${a[2]})`;
    const rgba = (a, al) => `rgba(${a[0]},${a[1]},${a[2]},${al})`;
    const darken = (a, f) => [clamp(a[0] * f), clamp(a[1] * f), clamp(a[2] * f)];
    const lighten = (a, f) => [clamp(a[0] + (255 - a[0]) * f), clamp(a[1] + (255 - a[1]) * f), clamp(a[2] + (255 - a[2]) * f)];

    return {
      rgbDom: rgb(dom),
      rgbVib: rgb(bestVib),
      vibInk: contrastInkRgb(bestVib),
      rgbDeep: rgb(darken(dom, 0.34)),
      rgbMid: rgb(darken(dom, 0.7)),
      rgbBright: rgb(lighten(bestVib, 0.28)),
      orbDom: rgba(dom, 0.72),
      orbVib: rgba(bestVib, 0.65),
      orbAvg: rgba(avg, 0.52)
    };
  } catch {
    return fallback;
  }
}

function cardRoundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

function cardFitText(c, text, x, y, maxW, maxSize, minSize, weight = 900, align = "left") {
  c.save();
  let size = maxSize;
  while (size > minSize) {
    c.font = `${weight} ${size}px system-ui, sans-serif`;
    if (c.measureText(text).width <= maxW) break;
    size -= 2;
  }
  c.font = `${weight} ${size}px system-ui, sans-serif`;
  c.textAlign = align;
  c.fillText(text, x, y, maxW);
  c.restore();
}

function cardTrackedText(c, text, x, y, tracking, align = "left") {
  let totalW = 0;
  for (let i = 0; i < text.length; i++) {
    totalW += c.measureText(text[i]).width + (i < text.length - 1 ? tracking : 0);
  }
  let cx = align === "center" ? x - totalW / 2 : (align === "right" ? x - totalW : x);
  c.save();
  c.textAlign = "left";
  for (let i = 0; i < text.length; i++) {
    c.fillText(text[i], cx, y);
    cx += c.measureText(text[i]).width + tracking;
  }
  c.restore();
}

function cardDrawPixhWordmark(c, x, y, height, color) {
  const s = height / 72;
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.fillStyle = color;
  c.fill(new Path2D("M 0 0 H 40 A 22 22 0 0 1 40 44 H 12 V 72 H 0 V 32 H 40 A 10 10 0 0 0 40 12 H 0 Z"));
  c.fillRect(84, 0, 12, 72);
  c.fill(new Path2D("M 118 0 H 133 L 184 72 H 169 Z"));
  c.fill(new Path2D("M 118 72 H 133 L 154 42 L 146.5 31.5 Z"));
  c.fill(new Path2D("M 169 0 H 184 L 164 28 L 156.5 17.5 Z"));
  c.fillRect(206, 0, 12, 72);
  c.fillRect(256, 0, 12, 72);
  c.fillRect(206, 30, 62, 12);
  c.restore();
  return 268 * s;
}

function cardDrawHeader(c, x, y, height, pal) {
  const wordW = 268 * (height / 72);
  const gap = Math.round(height * 0.45);
  const divW = Math.max(2.5, height * 0.08);
  const fontSize = Math.round(height * 0.62);
  const tracking = Math.round(fontSize * 0.22);

  cardDrawPixhWordmark(c, x, y, height, "#ffffff");
  const divX = x + wordW + gap;
  c.fillStyle = "rgba(255, 255, 255, 0.36)";
  c.fillRect(divX, y + height * 0.1, divW, height * 0.8);

  c.save();
  c.font = `800 ${fontSize}px system-ui, sans-serif`;
  c.fillStyle = pal.rgbBright;
  c.textBaseline = "middle";
  cardTrackedText(c, "GAMES", divX + divW + gap, y + height / 2 + 1, tracking, "left");
  c.restore();
}

function cardDrawGlassGamePill(c, text, x, y, align, fontSize, pal, maxW = 540) {
  c.save();
  const upper = String(text || "PIXH GAME").toUpperCase();
  let fs = fontSize;
  while (fs > 16) {
    c.font = `900 ${fs}px system-ui, sans-serif`;
    if (c.measureText(upper).width + fs * 1.9 <= maxW) break;
    fs -= 2;
  }
  c.font = `900 ${fs}px system-ui, sans-serif`;
  const tw = c.measureText(upper).width;
  const padX = Math.round(fs * 0.95);
  const h = Math.round(fs * 1.9);
  const w = tw + padX * 2;
  const px = align === "center" ? x - w / 2 : x;
  const py = y - h / 2;

  cardRoundRect(c, px, py, w, h, h / 2);
  const g = c.createLinearGradient(px, py, px, py + h);
  g.addColorStop(0, "rgba(255, 255, 255, 0.30)");
  g.addColorStop(0.5, "rgba(255, 255, 255, 0.14)");
  g.addColorStop(1, "rgba(255, 255, 255, 0.08)");
  c.fillStyle = g;
  c.shadowColor = pal.orbVib;
  c.shadowBlur = 22;
  c.fill();

  c.shadowBlur = 0;
  c.lineWidth = 2.5;
  c.strokeStyle = "rgba(255, 255, 255, 0.62)";
  c.stroke();

  c.beginPath();
  c.moveTo(px + h * 0.5, py + 2);
  c.lineTo(px + w - h * 0.5, py + 2);
  c.strokeStyle = "rgba(255, 255, 255, 0.78)";
  c.lineWidth = 1.5;
  c.stroke();

  c.fillStyle = "#ffffff";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.shadowColor = "rgba(0, 0, 0, 0.35)";
  c.shadowBlur = 8;
  c.fillText(upper, px + w / 2, py + h / 2 + 1);
  c.restore();
}

function cardDrawAvatar(c, cx, cy, r, ringColor, tag, pal, avatarImg) {
  c.save();
  c.shadowColor = ringColor;
  c.shadowBlur = 22;
  c.beginPath();
  c.arc(cx, cy, r + 5, 0, Math.PI * 2);
  c.fillStyle = ringColor;
  c.fill();
  c.restore();

  c.save();
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.clip();
  if (avatarImg) {
    const scale = Math.max((r * 2) / avatarImg.width, (r * 2) / avatarImg.height);
    const dw = avatarImg.width * scale, dh = avatarImg.height * scale;
    c.drawImage(avatarImg, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    const grad = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    grad.addColorStop(0, pal.rgbVib);
    grad.addColorStop(1, pal.rgbDeep);
    c.fillStyle = grad;
    c.fillRect(cx - r, cy - r, r * 2, r * 2);
    c.fillStyle = "#ffffff";
    c.font = `900 ${Math.round(r * 0.92)}px system-ui, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText((tag || "P").trim()[0].toUpperCase(), cx, cy + 3);
  }
  c.restore();
}

function cardDrawCharacter(c, img, cx, cy, maxSize, pal, isFullBannerFallback = false) {
  const halo = c.createRadialGradient(cx, cy, maxSize * 0.08, cx, cy, maxSize * 0.65);
  halo.addColorStop(0, pal.orbVib);
  halo.addColorStop(0.55, pal.orbDom);
  halo.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = halo;
  c.beginPath();
  c.arc(cx, cy, maxSize * 0.65, 0, Math.PI * 2);
  c.fill();

  if (!img) return;
  if (isFullBannerFallback) {
    // Graceful circular spotlight if a future game doesn't have a transparent characterImg yet
    const r = maxSize * 0.44;
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.clip();
    const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    c.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    c.restore();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.lineWidth = 6;
    c.strokeStyle = "rgba(255,255,255,0.62)";
    c.stroke();
    return;
  }

  const scale = Math.min(maxSize / img.width, maxSize / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  c.save();
  c.shadowColor = "rgba(0, 0, 0, 0.42)";
  c.shadowBlur = 32;
  c.shadowOffsetY = 16;
  c.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  c.restore();
}

async function resolveGameCardAssets(game) {
  const bannerUrl = game?.banner ? resolveMediaUrl(game.banner) : "";
  const explicitChar = game?.characterImg ? resolveMediaUrl(game.characterImg) : "";
  const idSlug = String(game?.id || "").toLowerCase();
  const matchText = `${game?.id || ""} ${game?.title || ""} ${game?.path || ""}`.toLowerCase();

  const autoCharCandidates = [];
  if (explicitChar) autoCharCandidates.push(explicitChar);
  if (matchText.includes("penguin")) {
    autoCharCandidates.push(BUILTIN_CHARACTER_SPRITES.penguin);
  } else if (matchText.includes("aura")) {
    autoCharCandidates.push(BUILTIN_CHARACTER_SPRITES.aura);
  }
  if (idSlug) {
    autoCharCandidates.push(resolveMediaUrl(`assets/characters/${idSlug}.png`));
  }

  const bannerImg = await loadCorsSafeImage(bannerUrl);
  let charImg = null;
  for (const url of autoCharCandidates) {
    if (!url) continue;
    charImg = await loadCorsSafeImage(url);
    if (charImg) break;
  }
  const avatarSrc = getPixhPlayerAvatar();
  const avatarImg = avatarSrc ? await loadCorsSafeImage(avatarSrc) : null;
  const isFallback = !charImg && !!bannerImg;
  const pal = sampleBannerPalette(bannerImg || charImg);
  return { charImg: charImg || bannerImg, isFallback, avatarImg, pal };
}

async function renderShareCardCanvas(canvas, { gameId, rank, score, style = "story" }) {
  const game = (storeData?.games || []).find((g) => g.id === gameId) || { id: gameId, title: "PIXH Game" };
  const title = game.title || "PIXH Game";
  const tag = getPixhPlayerName();
  const isRanked = Number(rank) > 0;
  const scoreStr = Number(score || 0).toLocaleString();
  const { charImg, isFallback, avatarImg, pal } = await resolveGameCardAssets(game);

  const rp = !isRanked
    ? { main: pal.rgbVib, ink: pal.vibInk, label: "NEW PERSONAL BEST" }
    : (rank === 1
      ? { main: "#fbbf24", ink: "#1c1006", label: "CHAMPION · #1" }
      : (rank === 2
        ? { main: "#e2e8f0", ink: "#0f172a", label: "RUNNER-UP · #2" }
        : { main: pal.rgbVib, ink: pal.vibInk, label: `GLOBAL TOP 50 · #${rank}` }));

  const isStory = style === "story";
  const W = 1080;
  const H = isStory ? 1920 : 1080;
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d");

  // Adaptive game-color background
  const bg = c.createLinearGradient(0, 0, W * 0.35, H);
  bg.addColorStop(0, pal.rgbDeep);
  bg.addColorStop(0.5, pal.rgbMid);
  bg.addColorStop(1, pal.rgbDeep);
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  [[W * 0.16, H * 0.16, W * 0.60, pal.orbDom], [W * 0.84, H * 0.32, W * 0.56, pal.orbVib], [W * 0.48, H * 0.88, W * 0.62, pal.orbAvg]].forEach(([ox, oy, or, col]) => {
    const og = c.createRadialGradient(ox, oy, 10, ox, oy, or);
    og.addColorStop(0, col);
    og.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = og;
    c.fillRect(0, 0, W, H);
  });

  c.save();
  c.strokeStyle = "rgba(255,255,255,0.045)";
  c.lineWidth = 2;
  for (let i = -H; i < W + H; i += 96) {
    c.beginPath(); c.moveTo(i, 0); c.lineTo(i - H * 0.45, H); c.stroke();
  }
  c.restore();

  if (style === "glass") {
    c.save();
    cardRoundRect(c, 56, 56, W - 112, H - 112, 54);
    c.fillStyle = "rgba(9, 12, 22, 0.28)";
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = "rgba(255, 255, 255, 0.40)";
    c.stroke();
    c.restore();

    cardDrawHeader(c, 114, 115, 36, pal);
    cardRoundRect(c, W - 404, 108, 290, 50, 25);
    c.fillStyle = rp.main;
    c.fill();
    c.fillStyle = rp.ink;
    c.textBaseline = "middle";
    cardFitText(c, rp.label, W - 259, 134, 256, 21, 15, 900, "center");

    cardDrawCharacter(c, charImg, 785, 410, 390, pal, isFallback);
    cardDrawAvatar(c, 194, 314, 74, rp.main, tag, pal, avatarImg);
    cardDrawGlassGamePill(c, title, 114, 448, "left", 23, pal, 450);

    c.textBaseline = "alphabetic";
    c.fillStyle = "#ffffff";
    cardFitText(c, tag, 114, 540, 450, 54, 30, 900, "left");
    cardDrawStreakBadge(c, 114, 562, getActiveStreakDays(), "left", 1.05);

    cardRoundRect(c, 114, 646, W - 228, 214, 38);
    c.fillStyle = "rgba(9, 12, 22, 0.56)";
    c.fill();
    c.lineWidth = 2.5;
    c.strokeStyle = pal.orbVib;
    c.stroke();

    if (isRanked) {
      c.fillStyle = "rgba(255,255,255,0.72)";
      c.font = "800 22px system-ui, sans-serif";
      c.textAlign = "center";
      c.fillText("GLOBAL RANK", 325, 714);
      c.fillStyle = rp.main;
      cardFitText(c, `#${rank}`, 325, 812, 340, 84, 52, 900, "center");

      c.fillStyle = "rgba(255,255,255,0.2)";
      c.fillRect(W / 2 - 1, 690, 2, 126);

      c.fillStyle = "rgba(255,255,255,0.72)";
      c.font = "800 22px system-ui, sans-serif";
      c.textAlign = "center";
      c.fillText("HIGH SCORE", 755, 714);
      c.fillStyle = "#ffffff";
      cardFitText(c, scoreStr, 755, 812, 370, 84, 44, 900, "center");
    } else {
      c.fillStyle = "rgba(255,255,255,0.72)";
      c.font = "800 24px system-ui, sans-serif";
      c.textAlign = "center";
      c.fillText("NEW HIGH SCORE", W / 2, 712);
      c.fillStyle = pal.rgbBright;
      cardFitText(c, scoreStr, W / 2, 818, 760, 96, 52, 900, "center");
    }

    c.fillStyle = "rgba(255,255,255,0.86)";
    c.font = "700 24px system-ui, sans-serif";
    c.textAlign = "center";
    c.fillText("Beat my score on PIXH Games", W / 2, 948);

  } else if (style === "poster") {
    if (isRanked) {
      c.fillStyle = "rgba(255,255,255,0.08)";
      c.font = "900 370px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      c.fillText(`#${rank}`, W / 2, 488);
    }

    cardDrawCharacter(c, charImg, W / 2, 326, 415, pal, isFallback);
    cardDrawGlassGamePill(c, title, W / 2, 588, "center", 25, pal, 680);
    cardDrawHeader(c, 74, 73, 36, pal);

    cardRoundRect(c, W - 364, 66, 290, 50, 25);
    c.fillStyle = rp.main;
    c.fill();
    c.fillStyle = rp.ink;
    c.textBaseline = "middle";
    cardFitText(c, rp.label, W - 219, 92, 256, 21, 15, 900, "center");

    cardRoundRect(c, 64, 662, W - 128, 338, 46);
    c.fillStyle = "rgba(9, 12, 22, 0.70)";
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = pal.rgbVib;
    c.stroke();

    cardDrawAvatar(c, 180, 780, 64, rp.main, tag, pal, avatarImg);

    c.textBaseline = "alphabetic";
    c.textAlign = "left";
    c.fillStyle = "rgba(255,255,255,0.65)";
    c.font = "800 21px system-ui, sans-serif";
    c.fillText("PLAYER", 272, 754);

    c.fillStyle = "#ffffff";
    cardFitText(c, tag, 272, 804, 390, 48, 26, 900, "left");
    cardDrawStreakBadge(c, 272, 822, getActiveStreakDays(), "left", 0.96);

    c.textAlign = "right";
    c.fillStyle = "rgba(255,255,255,0.68)";
    c.font = "800 21px system-ui, sans-serif";
    c.fillText("BEST SCORE", W - 114, 752);

    c.fillStyle = pal.rgbBright;
    cardFitText(c, scoreStr, W - 114, 822, 280, 72, 38, 900, "right");

    c.fillStyle = "rgba(255,255,255,0.16)";
    c.fillRect(114, 886, W - 228, 2);

    c.textAlign = "center";
    c.fillStyle = "rgba(255,255,255,0.88)";
    c.font = "700 24px system-ui, sans-serif";
    c.fillText("PLAY FREE ON PIXH GAMES", W / 2, 948);

  } else {
    // Story 9:16 (Stacked PIXH / GAMES)
    const logoW = 268 * (52 / 72);
    cardDrawPixhWordmark(c, (W - logoW) / 2, 118, 52, "#ffffff");
    c.save();
    c.fillStyle = pal.rgbBright;
    c.font = "800 24px system-ui, sans-serif";
    c.textBaseline = "top";
    cardTrackedText(c, "GAMES", W / 2, 188, 12, "center");
    c.restore();

    cardDrawCharacter(c, charImg, W / 2, 570, 580, pal, isFallback);
    cardDrawGlassGamePill(c, title, W / 2, 926, "center", 35, pal, 860);

    cardRoundRect(c, 76, 1012, W - 152, 558, 54);
    c.fillStyle = "rgba(9, 12, 22, 0.58)";
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = pal.orbVib;
    c.stroke();

    cardRoundRect(c, (W - 430) / 2, 1060, 430, 64, 32);
    c.fillStyle = rp.main;
    c.fill();
    c.fillStyle = rp.ink;
    c.textBaseline = "middle";
    cardFitText(c, rp.label, W / 2, 1093, 390, 27, 18, 900, "center");

    cardDrawAvatar(c, 232, 1236, 66, rp.main, tag, pal, avatarImg);
    c.textBaseline = "alphabetic";
    c.fillStyle = "#ffffff";
    cardFitText(c, tag, 328, 1244, 610, 54, 30, 900, "left");
    cardDrawStreakBadge(c, 328, 1266, getActiveStreakDays(), "left", 1.15);

    cardRoundRect(c, 136, 1344, W - 272, 174, 36);
    c.fillStyle = "rgba(255,255,255,0.08)";
    c.fill();
    c.textAlign = "center";
    c.fillStyle = "rgba(255,255,255,0.72)";
    c.font = "800 24px system-ui, sans-serif";
    c.fillText(isRanked ? "HIGH SCORE" : "NEW PERSONAL BEST", W / 2, 1396);
    c.fillStyle = pal.rgbBright;
    cardFitText(c, scoreStr, W / 2, 1492, 740, 98, 52, 900, "center");

    cardRoundRect(c, 168, 1650, W - 336, 112, 56);
    c.fillStyle = pal.rgbVib;
    c.fill();
    c.fillStyle = pal.vibInk;
    c.textBaseline = "middle";
    cardFitText(c, "CAN YOU BEAT MY SCORE?", W / 2, 1707, 680, 34, 22, 900, "center");
  }
}

function ensureRankShareModal() {
  let modal = document.getElementById("pixh-share-modal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "pixh-share-modal";
  modal.className = "pixh-share-modal hidden";
  modal.innerHTML = `
    <div class="pixh-share-sheet glass">
      <div class="pixh-share-head">
        <h3>Share Rank Card</h3>
        <button type="button" class="icon-btn glass-chip" id="pixh-share-close" aria-label="Close">✕</button>
      </div>
      <div class="pixh-share-seg" id="pixh-share-style-seg">
        <button type="button" class="active" data-style="story">Story 9:16</button>
        <button type="button" data-style="glass">Game Glass</button>
        <button type="button" data-style="poster">Spotlight</button>
      </div>
      <div class="pixh-share-canvas-wrap">
        <canvas id="pixh-share-canvas"></canvas>
      </div>
      <div class="pixh-share-actions">
        <button type="button" class="secondary-btn" id="pixh-share-save">Save PNG</button>
        <button type="button" class="primary-btn" id="pixh-share-native">${SHARE_ICON_SVG}<span>Share Card</span></button>
      </div>
    </div>
  `;
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });
  modal.querySelector("#pixh-share-close").onclick = () => modal.classList.add("hidden");
  modal.querySelectorAll("#pixh-share-style-seg button").forEach((b) => {
    b.onclick = () => {
      modal.querySelectorAll("#pixh-share-style-seg button").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      shareCardState.style = b.dataset.style;
      renderShareCardCanvas(modal.querySelector("#pixh-share-canvas"), shareCardState);
    };
  });
  function flashShareBtn(btn, label) {
    if (!btn) return;
    const orig = btn.dataset.origHtml || btn.innerHTML;
    btn.dataset.origHtml = orig;
    btn.innerHTML = `<span>${label}</span>`;
    clearTimeout(btn._fbTimer);
    btn._fbTimer = setTimeout(() => { btn.innerHTML = orig; }, 2200);
  }

  function exportCanvasPng(cv) {
    const dataUrl = cv.toDataURL("image/png");
    const base64 = dataUrl.split(",")[1] || "";
    return { dataUrl, base64 };
  }

  function triggerBrowserDownload(cv, fileName) {
    return new Promise((resolve) => {
      if (cv.toBlob) {
        cv.toBlob((blob) => {
          if (!blob) return resolve(false);
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          resolve(true);
        }, "image/png");
      } else {
        const a = document.createElement("a");
        a.href = cv.toDataURL("image/png");
        a.download = fileName;
        a.click();
        resolve(true);
      }
    });
  }

  async function saveRankCardPng(btn) {
    const cv = modal.querySelector("#pixh-share-canvas");
    const fileName = `pixh-${shareCardState.gameId || "rank"}-${shareCardState.style}-${Date.now().toString().slice(-4)}.png`;
    const plugins = window.Capacitor?.Plugins || {};
    vibrate(12);
    try {
      const { base64 } = exportCanvasPng(cv);
      if (plugins.Filesystem?.writeFile) {
        try {
          await plugins.Filesystem.writeFile({
            path: `PIXH-Games/${fileName}`,
            data: base64,
            directory: "DOCUMENTS",
            recursive: true
          });
          flashShareBtn(btn, "Saved to Documents!");
          return;
        } catch {
          // Scoped-storage fallback: write to CACHE and open Android Save/Share chooser
          const res = await plugins.Filesystem.writeFile({
            path: fileName,
            data: base64,
            directory: "CACHE",
            recursive: true
          });
          if (plugins.Share?.share && res?.uri) {
            await plugins.Share.share({
              title: "Save PIXH Rank Card",
              files: [res.uri],
              dialogTitle: "Save Rank Card PNG"
            });
            flashShareBtn(btn, "Ready to Save!");
            return;
          }
        }
      }
      await triggerBrowserDownload(cv, fileName);
      flashShareBtn(btn, "Saved PNG!");
    } catch (err) {
      console.error("Save PNG failed:", err);
      flashShareBtn(btn, "Save Failed");
    }
  }

  async function shareRankCardNative(btn) {
    const cv = modal.querySelector("#pixh-share-canvas");
    const game = (storeData?.games || []).find((g) => g.id === shareCardState.gameId);
    const liveGamesUrl = `${window.PIXH_CONFIG.LIBRARY_URL.replace(/\/+$/, "")}/#games`;
    const scoreStr = Number(shareCardState.score || 0).toLocaleString();
    const gameTitle = game?.title || "PIXH Games";
    const headline = shareCardState.rank > 0
      ? `I ranked #${shareCardState.rank} with ${scoreStr} pts in ${gameTitle} on PIXH Games! Can you beat me?`
      : `I scored ${scoreStr} in ${gameTitle} on PIXH Games! Can you beat me?`;
    const shareText = `${headline}\n\nTry live games & download the app:\n${liveGamesUrl}`;
    const fileName = `pixh-rank-${shareCardState.style}.png`;
    const plugins = window.Capacitor?.Plugins || {};
    vibrate(12);
    try {
      const { base64 } = exportCanvasPng(cv);
      if (plugins.Filesystem?.writeFile && plugins.Share?.share) {
        const res = await plugins.Filesystem.writeFile({
          path: fileName,
          data: base64,
          directory: "CACHE",
          recursive: true
        });
        await plugins.Share.share({
          title: "PIXH Games Rank Card",
          text: shareText,
          files: [res.uri],
          dialogTitle: "Share Rank Card"
        });
        flashShareBtn(btn, "Shared!");
        return;
      }
      const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
      if (blob) {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ title: "PIXH Games Rank Card", text: shareText, files: [file] });
          flashShareBtn(btn, "Shared!");
          return;
        }
      }
      await triggerBrowserDownload(cv, fileName);
      flashShareBtn(btn, "Saved PNG!");
    } catch (err) {
      if (err?.name === "AbortError" || String(err?.message || "").toLowerCase().includes("cancel")) return;
      console.error("Share Card failed:", err);
      await saveRankCardPng(btn);
    }
  }

  modal.querySelector("#pixh-share-save").onclick = (e) => saveRankCardPng(e.currentTarget);
  modal.querySelector("#pixh-share-native").onclick = (e) => shareRankCardNative(e.currentTarget);
  document.body.appendChild(modal);
  return modal;
}

function openRankShareModal({ gameId, rank, score }) {
  shareCardState = { ...shareCardState, gameId, rank: Number(rank || 0), score: Number(score || 0) };
  const modal = ensureRankShareModal();
  modal.classList.remove("hidden");
  renderShareCardCanvas(modal.querySelector("#pixh-share-canvas"), shareCardState);
}

// === Custom PIXH-Logo-Inspired Geometric Mini Clock (Top-Left Notch Ear) ===
const PIXH_CLOCK_GLYPHS = {
  "0": {
    w: 46,
    svg: `<path d="M 12 0 H 30 A 16 16 0 0 1 46 16 V 56 A 16 16 0 0 1 30 72 H 16 A 16 16 0 0 1 0 56 V 16 H 12 V 54 A 6 6 0 0 0 18 60 H 28 A 6 6 0 0 0 34 54 V 18 A 6 6 0 0 0 28 12 H 12 Z"/>`
  },
  "1": {
    w: 24,
    svg: `<path d="M 0 0 H 24 V 72 H 12 V 12 H 0 Z"/>`
  },
  "2": {
    w: 46,
    svg: `<path d="M 0 0 H 30 A 16 16 0 0 1 46 16 V 26 A 16 16 0 0 1 30 42 H 12 V 60 H 46 V 72 H 0 V 30 H 30 A 4 4 0 0 0 34 26 V 16 A 4 4 0 0 0 30 12 H 0 Z"/>`
  },
  "3": {
    w: 46,
    svg: `<path d="M 0 0 H 30 A 16 16 0 0 1 46 16 V 56 A 16 16 0 0 1 30 72 H 0 V 60 H 30 A 4 4 0 0 0 34 56 V 46 A 4 4 0 0 0 30 42 H 12 V 30 H 30 A 4 4 0 0 0 34 26 V 16 A 4 4 0 0 0 30 12 H 0 Z"/>`
  },
  "4": {
    w: 44,
    svg: `<path d="M 0 0 H 12 V 34 H 32 V 0 H 44 V 72 H 32 V 46 H 0 Z"/>`
  },
  "5": {
    w: 46,
    svg: `<path d="M 0 0 H 46 V 12 H 12 V 30 H 30 A 16 16 0 0 1 46 46 V 56 A 16 16 0 0 1 30 72 H 0 V 60 H 30 A 4 4 0 0 0 34 56 V 46 A 4 4 0 0 0 30 42 H 0 Z"/>`
  },
  "6": {
    w: 46,
    svg: `<path fill-rule="evenodd" d="M 16 0 H 46 V 12 H 16 A 4 4 0 0 0 12 16 V 30 H 30 A 16 16 0 0 1 46 46 V 56 A 16 16 0 0 1 30 72 H 16 A 16 16 0 0 1 0 56 V 16 A 16 16 0 0 1 16 0 Z M 12 42 V 56 A 4 4 0 0 0 16 60 H 30 A 4 4 0 0 0 34 56 V 46 A 4 4 0 0 0 30 42 Z"/>`
  },
  "7": {
    w: 44,
    svg: `<path d="M 0 0 H 44 V 12 L 22 72 H 9 L 30 12 H 0 Z"/>`
  },
  "8": {
    w: 46,
    svg: `<path fill-rule="evenodd" d="M 16 0 H 30 A 16 16 0 0 1 46 16 V 56 A 16 16 0 0 1 30 72 H 16 A 16 16 0 0 1 0 56 V 16 A 16 16 0 0 1 16 0 Z M 16 12 A 4 4 0 0 0 12 16 V 30 H 34 V 16 A 4 4 0 0 0 30 12 Z M 12 42 V 56 A 4 4 0 0 0 16 60 H 30 A 4 4 0 0 0 34 56 V 42 Z"/>`
  },
  "9": {
    w: 46,
    svg: `<path fill-rule="evenodd" d="M 16 0 H 30 A 16 16 0 0 1 46 16 V 56 A 16 16 0 0 1 30 72 H 0 V 60 H 30 A 4 4 0 0 0 34 56 V 42 H 16 A 16 16 0 0 1 0 26 V 16 A 16 16 0 0 1 16 0 Z M 16 12 A 4 4 0 0 0 12 16 V 26 A 4 4 0 0 0 16 30 H 34 V 16 A 4 4 0 0 0 30 12 Z"/>`
  },
  ":": {
    w: 16,
    svg: `<rect class="pixh-clk-dot" x="2" y="16" width="12" height="12"/><rect class="pixh-clk-dot" x="2" y="44" width="12" height="12"/>`
  }
};

function renderPixhClockSvg(timeDigits) {
  let x = 0;
  const gap = 11;
  const parts = [];
  for (const ch of timeDigits) {
    const g = PIXH_CLOCK_GLYPHS[ch];
    if (!g) continue;
    parts.push(`<g transform="translate(${x},0)">${g.svg}</g>`);
    x += g.w + gap;
  }
  const totalW = Math.max(1, x - gap);
  return `<svg class="pixh-mini-clock-svg" viewBox="0 0 ${totalW} 72" fill="currentColor" aria-hidden="true">${parts.join("")}</svg>`;
}

function initPixhMiniClock() {
  const topbar = el("store-topbar");
  if (!topbar) return;
  let clockEl = el("pixh-mini-clock");
  if (!clockEl) {
    clockEl = document.createElement("div");
    clockEl.id = "pixh-mini-clock";
    clockEl.className = "pixh-mini-clock";
    clockEl.setAttribute("aria-hidden", "true");
    topbar.prepend(clockEl);
  }
  let lastStamp = "";
  const updateClock = () => {
    const now = new Date();
    const h24 = now.getHours();
    const h12 = h24 % 12 || 12;
    const mins = String(now.getMinutes()).padStart(2, "0");
    const mer = h24 >= 12 ? "PM" : "AM";
    const stamp = `${h12}:${mins} ${mer}`;
    const markup = `${renderPixhClockSvg(`${h12}:${mins}`)}<span class="pixh-mini-clock-meridiem">${mer}</span>`;
    window.__pixhClockMarkup = markup;
    document.querySelectorAll(".pixh-mini-clock").forEach((node) => {
      if (node.dataset.stamp !== stamp) {
        node.dataset.stamp = stamp;
        node.innerHTML = markup;
      }
    });
    if (stamp === lastStamp) return;
    lastStamp = stamp;
  };
  updateClock();
  setInterval(updateClock, 5000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) updateClock();
  });
}

window.applyPixhCatalog = applyCatalog;
window.reloadPixhStore = loadCatalog;

// Keep immersive fullscreen on app launch
Plugins.StatusBar?.hide?.().catch?.(() => {});
applyMode(localStorage.getItem("pixh_mode") || "auto");
const cachedCatalog = JSON.parse(localStorage.getItem("pixh_cached_catalog") || "null");
if (cachedCatalog) {
  lastCatalogHash = JSON.stringify(cachedCatalog);
  applyCatalog(cachedCatalog);
}
loadCatalog(!cachedCatalog);
loadPlayStats();
initPixhMiniClock();
initPushNotifications();

// === STEP 2 (LAYOUT 1): 100-DAY STREAK BADGES + UNIFIED FULL-SCREEN COMPETE HUB (MISSIONS + TOP 50) ===
const PIXH_STREAK_TIERS = [
  { min: 1,   max: 2,    icon: "⚡", tag: "SPARK",     cls: "pixh-sb-t1",  bg: "#38bdf8", fg: "#04131f" },
  { min: 3,   max: 6,    icon: "🔥", tag: "ON FIRE",   cls: "pixh-sb-t2",  bg: "#fbbf24", fg: "#1c1006" },
  { min: 7,   max: 13,   icon: "⚔️", tag: "STRIKER",   cls: "pixh-sb-t3",  bg: "#6366f1", fg: "#ffffff" },
  { min: 14,  max: 20,   icon: "💎", tag: "ACE",       cls: "pixh-sb-t4",  bg: "#10b981", fg: "#042016" },
  { min: 21,  max: 29,   icon: "🚀", tag: "BLAZER",    cls: "pixh-sb-t5",  bg: "#f97316", fg: "#ffffff" },
  { min: 30,  max: 49,   icon: "👑", tag: "MASTER",    cls: "pixh-sb-t6",  bg: "#9333ea", fg: "#ffffff" },
  { min: 50,  max: 69,   icon: "🌟", tag: "GRAND",     cls: "pixh-sb-t7",  bg: "#e11d48", fg: "#ffffff" },
  { min: 70,  max: 89,   icon: "☄️", tag: "TITAN",     cls: "pixh-sb-t8",  bg: "#dc2626", fg: "#ffffff" },
  { min: 90,  max: 99,   icon: "🔮", tag: "MYTHIC",    cls: "pixh-sb-t9",  bg: "#a855f7", fg: "#ffffff" },
  { min: 100, max: 9999, icon: "🏆", tag: "CENTURION", cls: "pixh-sb-t10", bg: "#facc15", fg: "#0f172a" }
];

const BACK_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>`;

let competeActiveTab = "missions"; // "missions" | "leaderboard"
let lbNavDocked = false;

function getLocalDayKey(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getActiveStreakDays() {
  const days = Number(localStorage.getItem("pixh_streak_days") || 0);
  const lastDay = localStorage.getItem("pixh_streak_last_day") || "";
  if (days <= 0 || !lastDay) return 0;
  const today = getLocalDayKey(0);
  const yesterday = getLocalDayKey(-1);
  if (lastDay === today || lastDay === yesterday) return days;
  localStorage.setItem("pixh_streak_days", "0");
  return 0;
}

function getStreakTier(days) {
  const d = Number(days || 0);
  if (d <= 0) return null;
  return PIXH_STREAK_TIERS.find((t) => d >= t.min && d <= t.max) || PIXH_STREAK_TIERS[PIXH_STREAK_TIERS.length - 1];
}

function renderStreakBadgeHtml(days, compact = false) {
  const t = getStreakTier(days);
  if (!t) return "";
  return `<span class="pixh-streak-badge ${t.cls}${compact ? " is-compact" : ""}">${t.icon} ${days}d ${t.tag}</span>`;
}

function cardDrawStreakBadge(c, x, y, days, align = "left", scale = 1) {
  const t = getStreakTier(days);
  if (!t) return;
  const label = `${t.icon} ${days}d ${t.tag}`;
  c.save();
  const fs = Math.round(20 * scale);
  c.font = `900 ${fs}px system-ui, sans-serif`;
  const tw = c.measureText(label).width;
  const padX = Math.round(14 * scale);
  const h = Math.round(34 * scale);
  const w = tw + padX * 2;
  const px = align === "center" ? x - w / 2 : (align === "right" ? x - w : x);
  cardRoundRect(c, px, y, w, h, h / 2);
  c.fillStyle = t.bg;
  c.fill();
  c.fillStyle = t.fg;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(label, px + w / 2, y + h / 2 + 1);
  c.restore();
}

function loadDailyMissionStore() {
  const today = getLocalDayKey(0);
  try {
    const raw = JSON.parse(localStorage.getItem("pixh_daily_missions_v1") || "null");
    if (raw && raw.day === today && raw.games) return raw;
  } catch {}
  const fresh = { day: today, games: {}, streakClaimed: false };
  localStorage.setItem("pixh_daily_missions_v1", JSON.stringify(fresh));
  return fresh;
}

function saveDailyMissionStore(data) {
  localStorage.setItem("pixh_daily_missions_v1", JSON.stringify(data));
}

function getGameMissionState(store, gameId) {
  if (!store.games[gameId]) {
    const savedRank = Number(localStorage.getItem(`pixh_rank_${gameId}`) || 0);
    const savedPb = Number(localStorage.getItem(`pixh_pb_${gameId}`) || 0);
    const targetScore = savedPb > 0
      ? Math.max(200, Math.round((savedPb * 1.1) / 25) * 25)
      : 300;
    store.games[gameId] = {
      startRank: savedRank,
      currentRank: savedRank,
      todayBest: 0,
      targetScore,
      rounds: 0,
      allNotified: false
    };
  }
  return store.games[gameId];
}

function nextLeaderboardTier(rank) {
  if (!rank || rank > 50) return 50;
  if (rank > 30) return 30;
  if (rank > 20) return 20;
  if (rank > 10) return 10;
  if (rank > 3) return 3;
  return 1;
}

function computeGameMissions(game) {
  const store = loadDailyMissionStore();
  const s = getGameMissionState(store, game.id);
  saveDailyMissionStore(store);

  const tierTarget = nextLeaderboardTier(s.startRank);
  const climbNeeded = s.startRank > 3 ? 3 : (s.startRank > 1 ? s.startRank - 1 : 0);
  const climbGoalRank = s.startRank > 3 ? s.startRank - 3 : 1;
  const passed = s.startRank > 0 && s.currentRank > 0 ? Math.max(0, s.startRank - s.currentRank) : 0;

  const m1Done = s.todayBest >= s.targetScore;
  const m2Done = s.startRank === 1
    ? s.todayBest >= s.targetScore
    : (s.startRank === 0 ? (s.currentRank > 0 && s.currentRank <= 50) : passed >= climbNeeded);
  const m3Done = s.currentRank > 0 && s.currentRank <= tierTarget;
  const m4Done = s.rounds >= 3;

  return [
    {
      id: "score",
      icon: "🎯",
      label: `Score ${s.targetScore.toLocaleString()}+ in one run`,
      sub: `Daily score target · ${game.title}`,
      pct: Math.min(100, Math.round((s.todayBest / Math.max(1, s.targetScore)) * 100)),
      prog: `${s.todayBest.toLocaleString()}/${s.targetScore.toLocaleString()}`,
      done: m1Done
    },
    {
      id: "climb",
      icon: "🚀",
      label: s.startRank === 0
        ? "Enter the Global Top 50"
        : (s.startRank === 1 ? "Defend #1 with a daily target run" : `Pass ${climbNeeded} player${climbNeeded > 1 ? "s" : ""} above you`),
      sub: s.startRank > 1 ? `Climb #${s.startRank} → #${climbGoalRank} on Leaderboard` : "Global Leaderboard rivalry",
      pct: s.startRank === 0 ? (m2Done ? 100 : 0) : Math.min(100, Math.round((passed / Math.max(1, climbNeeded)) * 100)),
      prog: s.startRank === 0 ? (m2Done ? "In Top 50" : "0/1") : `${Math.min(passed, climbNeeded)}/${climbNeeded}`,
      done: m2Done
    },
    {
      id: "tier",
      icon: "🏆",
      label: tierTarget === 1 ? "Claim #1 on the Leaderboard" : `Reach Top ${tierTarget} on Leaderboard`,
      sub: s.currentRank > 0 ? `Currently #${s.currentRank}` : "Post a score to enter rankings",
      pct: m3Done ? 100 : (s.currentRank > 0 ? Math.max(15, Math.min(90, Math.round((tierTarget / s.currentRank) * 100))) : 0),
      prog: m3Done ? `Top ${tierTarget}!` : (s.currentRank > 0 ? `#${s.currentRank} → #${tierTarget}` : "0/1"),
      done: m3Done
    },
    {
      id: "rounds",
      icon: "🎮",
      label: "Play 3 rounds today",
      sub: `Daily activity · ${game.title}`,
      pct: Math.min(100, Math.round((s.rounds / 3) * 100)),
      prog: `${Math.min(s.rounds, 3)}/3`,
      done: m4Done
    }
  ];
}

function checkAndAwardDailyStreak(gameId) {
  const game = (storeData?.games || []).find((g) => g.id === gameId);
  if (!game) return;
  const missions = computeGameMissions(game);
  if (!missions.every((m) => m.done)) return;

  const store = loadDailyMissionStore();
  const s = getGameMissionState(store, gameId);
  const today = getLocalDayKey(0);
  const yesterday = getLocalDayKey(-1);

  if (!store.streakClaimed) {
    const prevLast = localStorage.getItem("pixh_streak_last_day") || "";
    const prevDays = Number(localStorage.getItem("pixh_streak_days") || 0);
    const nextDays = prevLast === yesterday ? prevDays + 1 : (prevLast === today ? Math.max(1, prevDays) : 1);
    localStorage.setItem("pixh_streak_days", String(nextDays));
    localStorage.setItem("pixh_streak_last_day", today);
    store.streakClaimed = true;
    s.allNotified = true;
    saveDailyMissionStore(store);

    const tier = getStreakTier(nextDays);
    showMissionBannerToast(
      `STREAK BADGE UNLOCKED · ${nextDays} DAY${nextDays > 1 ? "S" : ""}`,
      `${tier.icon} ${tier.tag} Active Everywhere!`,
      "Showing on Home, Compete Hub & Rank Cards while your streak stays alive."
    );
  } else if (!s.allNotified) {
    s.allNotified = true;
    saveDailyMissionStore(store);
    showMissionBannerToast("ALL MISSIONS CLEAR!", `${game.title} Completed`, "Your daily streak is locked in for today.");
  }
  syncCompeteNavBadge();
}

function recordMissionRound(gameId) {
  if (!gameId) return;
  const store = loadDailyMissionStore();
  const s = getGameMissionState(store, gameId);
  s.rounds += 1;
  saveDailyMissionStore(store);
  checkAndAwardDailyStreak(gameId);
  syncCompeteNavBadge();
}

function updateMissionsFromGameOver(gameId, score, newRank, prevRank) {
  if (!gameId) return;
  const store = loadDailyMissionStore();
  const s = getGameMissionState(store, gameId);
  s.todayBest = Math.max(s.todayBest, Number(score || 0));
  if (newRank > 0) {
    if (s.startRank === 0 && prevRank > 0) s.startRank = prevRank;
    s.currentRank = newRank;
  }
  saveDailyMissionStore(store);
  checkAndAwardDailyStreak(gameId);
  syncCompeteNavBadge();
  if (el("leaderboard-modal") && !el("leaderboard-modal").classList.contains("hidden") && competeActiveTab === "missions") {
    renderCompeteMissionsTab();
  }
}

function showMissionBannerToast(badge, title, sub) {
  hideGameOverShareToast();
  const toast = document.createElement("div");
  toast.id = "pixh-milestone-toast";
  toast.className = "pixh-milestone-toast";
  toast.innerHTML = `
    <div class="pixh-mt-info">
      <span class="pixh-mt-badge">${esc(badge)}</span>
      <div class="pixh-mt-title">${esc(title)}</div>
      <div class="pixh-mt-sub">${esc(sub)}</div>
    </div>
    <div class="pixh-mt-btns">
      <button type="button" class="pixh-mt-share">Compete</button>
      <button type="button" class="pixh-mt-close" aria-label="Dismiss">✕</button>
    </div>
  `;
  toast.querySelector(".pixh-mt-share").onclick = () => {
    hideGameOverShareToast();
    openFullscreenLeaderboard("missions");
  };
  toast.querySelector(".pixh-mt-close").onclick = hideGameOverShareToast;
  document.body.appendChild(toast);
  milestoneToastTimer = setTimeout(hideGameOverShareToast, 7000);
}

// === Home Navbar: Keep Only 3 Clean Right Icons + Live Dot on 🏆 + Streak Pill on Logo ===
function syncCompeteNavBadge() {
  const streak = getActiveStreakDays();
  const lbBtn = el("lb-btn");
  if (lbBtn) {
    lbBtn.classList.add("pixh-compete-nav-btn");
    lbBtn.title = "Daily Missions & Leaderboard";
    let dot = el("compete-nav-dot");
    if (!dot) {
      dot = document.createElement("span");
      dot.id = "compete-nav-dot";
      dot.className = "pixh-nav-dot hidden";
      lbBtn.appendChild(dot);
    }
    const liveGames = (storeData?.games || []).filter((g) => g.status === "live");
    const firstGame = liveGames[0];
    const remaining = firstGame ? computeGameMissions(firstGame).filter((m) => !m.done).length : 0;
    if (streak > 0 && remaining === 0) {
      dot.textContent = "🔥";
      dot.classList.remove("hidden");
      dot.classList.add("streak-on");
    } else if (remaining > 0) {
      dot.textContent = String(remaining);
      dot.classList.remove("hidden", "streak-on");
    } else {
      dot.classList.add("hidden");
    }
  }

  const brand = document.querySelector("#store-topbar .pixh-header-brand");
  if (brand) {
    let slot = el("home-streak-badge-slot");
    if (!slot) {
      slot = document.createElement("span");
      slot.id = "home-streak-badge-slot";
      slot.className = "pixh-home-streak-slot";
      brand.appendChild(slot);
    }
    slot.innerHTML = renderStreakBadgeHtml(streak, true);
  }
}

// === Unified Full-Screen 🏆 Compete Hub (Daily Missions + Global Top 50 Inside One Page) ===
function renderCompeteMissionsTab() {
  const wrap = el("compete-missions-panel");
  if (!wrap) return;
  const liveGames = (storeData?.games || []).filter((g) => g.status === "live");
  if (!liveGames.length) {
    wrap.innerHTML = `<div class="lb-empty"><strong>No live games yet</strong></div>`;
    return;
  }
  const activeGame = liveGames.find((g) => g.id === lbActiveGameId) || liveGames[0];
  const streak = getActiveStreakDays();
  const nextTier = PIXH_STREAK_TIERS.find((t) => t.min > streak);
  const missions = computeGameMissions(activeGame);

  wrap.innerHTML = `
    <div class="pixh-badge-hero${streak > 0 ? " is-active" : ""}">
      <div class="pixh-bh-info">
        <div class="pixh-bh-top">
          <span class="pixh-bh-title">${streak > 0 ? "Streak Badge Active" : "Unlock Streak Badge"}</span>
          ${renderStreakBadgeHtml(streak)}
        </div>
        <div class="pixh-bh-sub">${streak > 0
          ? `Active on Home, Leaderboard & Rank Cards while your streak remains.${nextTier ? ` Next tier at ${nextTier.min}d (${nextTier.icon} ${nextTier.tag}).` : " Max 100d tier reached!"}`
          : "Complete all 4 missions in any game today to unlock your 100-day tier badge everywhere."}</div>
      </div>
      <div class="pixh-bh-counter">
        <strong>${streak}</strong>
        <span>Days</span>
      </div>
    </div>
    <div class="pixh-missions-list">
      ${missions.map((m) => `
        <div class="pixh-dm-row${m.done ? " done" : ""}">
          <div class="pixh-dm-top">
            <div class="pixh-dm-left">
              <div class="pixh-dm-icon">${m.done ? "✓" : m.icon}</div>
              <div class="pixh-dm-text">
                <div class="pixh-dm-label">${esc(m.label)}</div>
                <div class="pixh-dm-sub">${esc(m.sub)}</div>
              </div>
            </div>
            ${m.done
              ? `<span class="pixh-dm-done">DONE</span>`
              : `<button type="button" class="pixh-dm-go" data-play-mission="${esc(activeGame.id)}">▶ Go</button>`}
          </div>
          <div class="pixh-dm-bar-row">
            <div class="pixh-dm-bar"><div class="pixh-dm-bar-fill" style="width:${m.pct}%;"></div></div>
            <span class="pixh-dm-prog">${esc(m.prog)}</span>
          </div>
        </div>
      `).join("")}
    </div>
  `;

  wrap.querySelectorAll("[data-play-mission]").forEach((b) => {
    b.onclick = () => {
      vibrate(12);
      el("leaderboard-modal")?.classList.add("hidden");
      openGame(activeGame);
    };
  });
}

function setCompeteHubTab(tab) {
  competeActiveTab = tab === "leaderboard" ? "leaderboard" : "missions";
  const modal = el("leaderboard-modal");
  if (!modal) return;
  modal.querySelectorAll("#compete-hub-seg button").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === competeActiveTab);
  });
  const missionsPanel = el("compete-missions-panel");
  const podiumEl = lbQuery("lb-podium", ".lb-podium, [id*='podium']");
  const listEl = lbQuery("lb-list", ".lb-list, .lb-rank-list, [id*='rank-list'], [id*='lb-list']");
  const myDock = lbQuery("lb-my-dock", ".lb-my-dock, .lb-me-bar");
  const isMissions = competeActiveTab === "missions";

  if (missionsPanel) missionsPanel.classList.toggle("hidden", !isMissions);
  if (podiumEl) podiumEl.classList.toggle("hidden", isMissions);
  if (listEl) listEl.classList.toggle("hidden", isMissions);
  if (myDock) myDock.classList.toggle("hidden", isMissions);

  if (isMissions) {
    renderCompeteMissionsTab();
  } else if (lbActiveGameId) {
    loadLeaderboard(lbActiveGameId);
  }
}

function upgradeLeaderboardToFullscreen() {
  const modal = el("leaderboard-modal");
  if (!modal || modal.dataset.fsUpgraded === "1") return;
  modal.dataset.fsUpgraded = "1";
  modal.classList.add("pixh-lb-fullscreen");

  const sheet = modal.querySelector(".lb-sheet, .sheet");
  const head = sheet?.querySelector(".sheet-head");
  const tabs = lbQuery("lb-game-tabs", ".lb-game-tabs, [id*='game-tabs']");
  const podium = lbQuery("lb-podium", ".lb-podium, [id*='podium']");
  if (!sheet || !head || !tabs) return;

  // Sticky Top Navbar (Back on Left, Title / Docked Game Tag Rail in Center)
  head.classList.add("pixh-fs-nav", "pixh-lb-fs-nav");
  head.innerHTML = `
    <div class="pixh-fs-left">
      <button type="button" class="icon-btn glass-chip" id="lb-fs-back" aria-label="Back">${BACK_ICON_SVG}</button>
    </div>
    <div class="pixh-fs-mid">
      <div class="pixh-fs-title-wrap">
        <div class="pixh-fs-title">Compete Hub</div>
        <div class="pixh-fs-sub">Daily Missions &amp; Global Top 50</div>
      </div>
      <div class="pixh-fs-dock-slot" id="lb-dock-slot"></div>
    </div>
  `;
  head.querySelector("#lb-fs-back").onclick = () => { vibrate(8); modal.classList.add("hidden"); };

  // Segmented 2-Tab Switch: 🎯 Daily Missions | 🏆 Global Top 50
  const seg = document.createElement("div");
  seg.id = "compete-hub-seg";
  seg.className = "pixh-hub-seg";
  seg.innerHTML = `
    <button type="button" class="active" data-tab="missions">🎯 Daily Missions</button>
    <button type="button" data-tab="leaderboard">🏆 Global Top 50</button>
  `;
  seg.querySelectorAll("button").forEach((b) => {
    b.onclick = () => { vibrate(8); setCompeteHubTab(b.dataset.tab); };
  });
  head.insertAdjacentElement("afterend", seg);

  // Wrap game tabs in scroll-docking host (shared by BOTH Missions & Leaderboard!)
  const host = document.createElement("div");
  host.id = "lb-tag-host";
  host.className = "pixh-fs-tag-host";
  tabs.parentElement.insertBefore(host, tabs);
  host.appendChild(tabs);

  // Missions Panel right below game tabs
  const missionsPanel = document.createElement("div");
  missionsPanel.id = "compete-missions-panel";
  missionsPanel.className = "pixh-compete-missions-panel";
  host.insertAdjacentElement("afterend", missionsPanel);

  // Scroll-docking handler with hysteresis dead-zone
  sheet.addEventListener("scroll", () => {
    const dockAt = 78;
    const undockAt = 46;
    const y = sheet.scrollTop;
    let next = lbNavDocked;
    if (!lbNavDocked && y >= dockAt) next = true;
    else if (lbNavDocked && y <= undockAt) next = false;
    if (next !== lbNavDocked) {
      lbNavDocked = next;
      const prevLeft = tabs.scrollLeft;
      head.classList.toggle("is-docked", next);
      (next ? el("lb-dock-slot") : host).appendChild(tabs);
      tabs.scrollLeft = prevLeft;
    }
  }, { passive: true });
}

function openFullscreenLeaderboard(defaultTab) {
  const modal = el("leaderboard-modal");
  if (!modal) return;
  upgradeLeaderboardToFullscreen();
  modal.classList.remove("hidden");
  const sheet = modal.querySelector(".lb-sheet, .sheet");
  if (sheet) sheet.scrollTop = 0;
  if (lbNavDocked) {
    lbNavDocked = false;
    modal.querySelector(".pixh-lb-fs-nav")?.classList.remove("is-docked");
    const tabs = lbQuery("lb-game-tabs", ".lb-game-tabs, [id*='game-tabs']");
    if (tabs) el("lb-tag-host")?.appendChild(tabs);
  }
  renderLbTabs();
  // Ensure switching game tabs also refreshes Daily Missions + auto-centers tapped pill
  const tabsWrap = lbQuery("lb-game-tabs", ".lb-game-tabs, [id*='game-tabs']");
  if (tabsWrap) {
    tabsWrap.querySelectorAll("button").forEach((b) => {
      const origClick = b.onclick;
      b.onclick = () => {
        if (origClick) origClick();
        b.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
        if (competeActiveTab === "missions") renderCompeteMissionsTab();
      };
    });
  }
  setCompeteHubTab(defaultTab || competeActiveTab || "missions");
}

syncCompeteNavBadge();
const _origApplyCatalogForCompete = applyCatalog;
applyCatalog = function(data) {
  _origApplyCatalogForCompete(data);
  syncCompeteNavBadge();
};

// === STAGE 1: FULL-SCREEN GAME DETAIL PAGE (PORTRAIT + LANDSCAPE) + POST-QUIT RECORD POPUP ===
window.__pixhAutoRecordNextRun = false;
window.__pixhActiveDetailGame = null;
window.__pixhSessionRecordHit = null;

function getDefaultControlsForGame(game) {
  if (Array.isArray(game.controls) && game.controls.length) return game.controls;
  const t = `${game.id || ""} ${game.title || ""}`.toLowerCase();
  if (t.includes("penguin") && t.includes("3d")) {
    return [
      { key: "🕹️ Left Thumb", desc: "Move & steer across glacier islands" },
      { key: "⬆️ Jump / Double", desc: "Leap cleanly over ice gaps" },
      { key: "⚡ Belly Slide", desc: "Boost speed down snowy slopes" },
      { key: "🎥 REC Toggle", desc: "Capture PIXH-bordered clip" }
    ];
  }
  if (t.includes("penguin")) {
    return [
      { key: "👆 Tap / Swipe Up", desc: "Jump over icy obstacles" },
      { key: "👇 Swipe Down", desc: "Duck & slide under barriers" },
      { key: "✨ Collect Coins", desc: "Build combos & boost score" },
      { key: "🎥 REC Toggle", desc: "Capture PIXH-bordered clip" }
    ];
  }
  if (t.includes("aura")) {
    return [
      { key: "👆 Tap / Hold", desc: "Charge & harvest pure aura" },
      { key: "⚡ Combo Timing", desc: "Chain streaks for bonus points" },
      { key: "🏆 Daily Missions", desc: "Complete 4 targets for streak" },
      { key: "🎥 REC Toggle", desc: "Capture PIXH-bordered clip" }
    ];
  }
  return [
    { key: "👆 Touch / Swipe", desc: "Responsive mobile controls" },
    { key: "🎯 Score Combos", desc: "Beat your Personal Best" },
    { key: "🏆 Global Top 50", desc: "Climb live leaderboards" },
    { key: "🎥 REC Toggle", desc: "Capture PIXH-bordered clip" }
  ];
}

function loadLocalMoments(gameId) {
  try { return JSON.parse(localStorage.getItem(`pixh_moments_${gameId}`) || "[]"); } catch { return []; }
}
function saveLocalMoments(gameId, list) {
  try { localStorage.setItem(`pixh_moments_${gameId}`, JSON.stringify(list.slice(0, 20))); } catch {}
}
function loadLocalReviews(gameId) {
  try { return JSON.parse(localStorage.getItem(`pixh_reviews_${gameId}`) || "[]"); } catch { return []; }
}
function saveLocalReviews(gameId, list) {
  try { localStorage.setItem(`pixh_reviews_${gameId}`, JSON.stringify(list.slice(0, 30))); } catch {}
}

function ensureGameDetailShell() {
  let page = el("pixh-game-detail-page");
  if (page) return page;
  page = document.createElement("section");
  page.id = "pixh-game-detail-page";
  page.className = "pixh-gd-overlay hidden";
  document.body.appendChild(page);
  return page;
}

function closeGameDetail(instant) {
  const page = el("pixh-game-detail-page");
  window.__pixhActiveDetailGame = null;
  if (!page || page.classList.contains("hidden")) return;
  if (instant) {
    page.classList.remove("is-open", "is-closing");
    page.classList.add("hidden");
    return;
  }
  page.classList.remove("is-open");
  page.classList.add("is-closing");
  clearTimeout(window.__pixhGdCloseTimer);
  window.__pixhGdCloseTimer = setTimeout(() => {
    page.classList.remove("is-closing");
    page.classList.add("hidden");
  }, 210);
}

function openGameDetail(game, opts) {
  if (!game) return;
  window.__pixhActiveDetailGame = game;
  const page = ensureGameDetailShell();
  const isLive = game.status === "live" && !!game.path;
  const plays = Number(playStats?.games?.[game.id] || 0);
  const pb = Number(localStorage.getItem(`pixh_pb_${game.id}`) || 0);
  const rank = Number(localStorage.getItem(`pixh_rank_${game.id}`) || 0);
  const bannerUrl = resolveMediaUrl(game.banner);
  const controls = getDefaultControlsForGame(game);
  const reviews = loadLocalReviews(game.id);
  const moments = loadLocalMoments(game.id);
  const avgRating = reviews.length
    ? (reviews.reduce((s, r) => s + Number(r.stars || 5), 0) / reviews.length).toFixed(1)
    : "4.9";
  const nextGoal = pb > 0 ? Math.ceil((pb + 250) / 100) * 100 : 1000;
  const ptsLeft = Math.max(0, nextGoal - pb);
  const goalPct = pb > 0 ? Math.min(94, Math.max(18, Math.round((pb / nextGoal) * 100))) : 12;
  const goalHint = pb > 0
    ? `${ptsLeft.toLocaleString()} pts to ${nextGoal.toLocaleString()}`
    : `First milestone: ${nextGoal.toLocaleString()}`;

  page.innerHTML = `
    <div class="pixh-gd-aura" aria-hidden="true">
      <div class="pixh-gd-orb o1"></div>
      <div class="pixh-gd-orb o2"></div>
      <div class="pixh-gd-orb o3"></div>
    </div>

    <header class="pixh-gd-nav" id="pixh-gd-nav">
      <div class="pixh-mini-clock pixh-gd-clock" aria-hidden="true">${window.__pixhClockMarkup || ""}</div>
      <div class="pixh-gd-nav-left">
        <div class="pixh-header-brand pixh-gd-brand">
          <svg class="pixh-header-wordmark" viewBox="0 0 268 72" fill="currentColor" aria-label="PIXH">
            <path d="M 0 0 H 40 A 22 22 0 0 1 40 44 H 12 V 72 H 0 V 32 H 40 A 10 10 0 0 0 40 12 H 0 Z"/>
            <rect x="84" y="0" width="12" height="72"/>
            <path d="M 118 0 H 133 L 184 72 H 169 Z"/>
            <path d="M 118 72 H 133 L 154 42 L 146.5 31.5 Z"/>
            <path d="M 169 0 H 184 L 164 28 L 156.5 17.5 Z"/>
            <rect x="206" y="0" width="12" height="72"/>
            <rect x="256" y="0" width="12" height="72"/>
            <rect x="206" y="30" width="62" height="12"/>
          </svg>
          <div class="pixh-header-stack">
            <span class="pixh-header-sub">GAMES</span>
            <span class="pixh-header-sub">STORE</span>
          </div>
        </div>
      </div>
      <div class="top-actions">
        <button type="button" class="icon-btn glass-chip" id="pixh-gd-settings" aria-label="Settings" title="Settings">
          ${el("settings-btn")?.innerHTML || `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`}
        </button>
      </div>
    </header>

    <div class="pixh-gd-scroll" id="pixh-gd-scroll">
      <div class="pixh-gd-left-pane">
        <div class="pixh-gd-hero-wrap">
          <button type="button" class="pixh-gd-hero-back" id="pixh-gd-back" aria-label="Back to Store">${BACK_ICON_SVG}</button>
          <div class="pixh-gd-hero">
            ${bannerUrl
              ? `<img src="${esc(bannerUrl)}" alt="${esc(game.title)}" />`
              : `<div class="pixh-gd-hero-fallback">${esc(game.emoji || "🎮")}</div>`}
          </div>
        </div>

        <div class="pixh-gd-power">
          <h1 class="pixh-gd-title">${esc(game.title)}</h1>
          <div class="pixh-gd-trust">
            <span class="star">★ ${avgRating}</span>
            <span>•</span>
            <span>${plays > 0 ? plays.toLocaleString() + " Plays" : "PIXH Original"}</span>
            ${(game.tags || []).slice(0, 2).map((t) => `<span>•</span><span>${esc(t)}</span>`).join("")}
          </div>

          <div class="pixh-gd-cta-row">
            <button type="button" class="pixh-gd-play-btn" id="pixh-gd-play" ${isLive ? "" : "disabled"}>
              ${isLive ? "▶ PLAY NOW" : "⏳ COMING SOON"}
            </button>
            ${isLive ? `
              <button type="button" class="pixh-gd-rec-btn${window.__pixhAutoRecordNextRun ? " armed" : ""}" id="pixh-gd-rec-toggle" title="Auto-Record Gameplay">
                <span class="pixh-gd-rec-dot"></span>
                <span class="lbl">${window.__pixhAutoRecordNextRun ? "ON" : "REC"}</span>
              </button>` : ""}
          </div>


          <div class="pixh-gd-hook">
            <div class="pixh-gd-hook-top">
              <span class="rk">🏆 ${rank > 0 ? `#${rank} Global` : "Unranked"} · PB ${pb.toLocaleString()}</span>
              <span class="pixh-gd-goal-hint">${goalHint}</span>
            </div>
            <div class="pixh-gd-hook-bar"><div class="pixh-gd-hook-fill" style="width:${goalPct}%"></div></div>
          </div>
        </div>
      </div>

      <div class="pixh-gd-right-pane">
        <div class="pixh-gd-tabs">
          <button type="button" class="pixh-gd-tab active" data-gd-tab="overview">🎮 Overview</button>
          <button type="button" class="pixh-gd-tab" data-gd-tab="moments">🎬 Moments (${moments.length})</button>
          <button type="button" class="pixh-gd-tab" data-gd-tab="reviews">⭐ Reviews (${reviews.length})</button>
        </div>

        <div class="pixh-gd-body">
          <div class="pixh-gd-panel active" id="pixh-gd-panel-overview">
            <div class="pixh-gd-card">
              <h3>How to Play <span style="font-size:10.5px;color:var(--muted);font-weight:700;">Quick Controls</span></h3>
              <div class="pixh-gd-ctrl-grid">
                ${controls.map((c) => `<div class="pixh-gd-ctrl"><div class="k">${esc(c.key)}</div><div class="d">${esc(c.desc)}</div></div>`).join("")}
              </div>
            </div>

            <div class="pixh-gd-card">
              <h3>About This Game</h3>
              <p>${esc(game.desc || game.description || "Play, chase the Global Top 50, complete daily missions, and share your best moments with the PIXH community.")}</p>
            </div>

            <div class="pixh-gd-room">
              <div>
                <div style="font-size:13px;font-weight:900;">👥 Play With Friends · Custom Room</div>
                <div style="font-size:11.5px;color:var(--muted);margin-top:3px;">Create a private room code and play together—unlocks automatically when multiplayer-compatible games launch.</div>
              </div>
              <span class="pixh-gd-room-badge">${game.multiplayer ? "Ready" : "Coming Soon"}</span>
            </div>
          </div>

          <div class="pixh-gd-panel" id="pixh-gd-panel-moments">
            <input type="file" id="pixh-gd-moment-file" accept="image/*,video/*" class="hidden" />
            <button type="button" class="pixh-gd-post-btn" id="pixh-gd-post-moment">＋ Share Your Best Moment (Photo or Video)</button>
            <div id="pixh-gd-moments-list"></div>
          </div>

          <div class="pixh-gd-panel" id="pixh-gd-panel-reviews">
            <div class="pixh-gd-card">
              <h3>Rate & Review</h3>
              <div class="pixh-gd-star-pick" id="pixh-gd-star-pick">
                ${[1,2,3,4,5].map((n) => `<button type="button" data-star="${n}" class="on">★</button>`).join("")}
              </div>
              <div class="pixh-gd-rev-form">
                <input type="text" id="pixh-gd-rev-input" placeholder="Share a quick review or pro tip..." maxlength="160" />
                <button type="button" id="pixh-gd-rev-submit">Post</button>
              </div>
            </div>
            <div class="pixh-gd-card" id="pixh-gd-reviews-list"></div>
          </div>
        </div>
      </div>
    </div>

    <div class="pixh-gd-sticky-dock" id="pixh-gd-sticky-dock">
      <div style="min-width:0;">
        <div style="font-size:13px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(game.title)}</div>
        <div style="font-size:11px;color:var(--accent);font-weight:800;">🏆 ${rank > 0 ? `#${rank} Global` : "Play Now"} · PB ${pb.toLocaleString()}</div>
      </div>
      ${isLive ? `<button type="button" class="pixh-gd-sticky-play" id="pixh-gd-sticky-play">▶ Play</button>` : ""}
    </div>
  `;

  clearTimeout(window.__pixhGdCloseTimer);
  if (opts && opts.instant) {
    page.classList.remove("hidden", "is-closing");
    page.classList.add("is-open");
  } else {
    page.classList.remove("hidden", "is-closing", "is-open");
    requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add("is-open")));
  }

  // Wire Scroll Nav & Thumb-Zone Sticky Play Dock
  const sc = el("pixh-gd-scroll");
  const nav = el("pixh-gd-nav");
  const dock = el("pixh-gd-sticky-dock");
  sc.addEventListener("scroll", () => {
    const y = sc.scrollTop;
    nav.classList.toggle("scrolled", y > 130);
    dock.classList.toggle("visible", y > 260);
  }, { passive: true });

  // Back & Settings (Detail Page Navbar)
  el("pixh-gd-back").onclick = () => { vibrate(10); closeGameDetail(); };
  if (el("pixh-gd-settings")) {
    el("pixh-gd-settings").onclick = () => {
      vibrate(8);
      el("settings-modal")?.classList.remove("hidden");
    };
  }

  // Launch Game
  const launchNow = () => {
    if (!isLive) return;
    vibrate(16);
    window.__pixhSessionRecordHit = null;
    closeGameDetail(true);
    openGame(game);
  };
  el("pixh-gd-play").onclick = launchNow;
  if (el("pixh-gd-sticky-play")) el("pixh-gd-sticky-play").onclick = launchNow;

  // Auto-Record Pre-Game Toggle (Default OFF for low-end phone performance)
  const recBtn = el("pixh-gd-rec-toggle");
  if (recBtn) {
    recBtn.onclick = () => {
      vibrate(12);
      window.__pixhAutoRecordNextRun = !window.__pixhAutoRecordNextRun;
      recBtn.classList.toggle("armed", window.__pixhAutoRecordNextRun);
      recBtn.querySelector(".lbl").textContent = window.__pixhAutoRecordNextRun ? "ON" : "REC";
    };
  }


  // Tabs
  page.querySelectorAll(".pixh-gd-tab").forEach((btn) => {
    btn.onclick = () => {
      page.querySelectorAll(".pixh-gd-tab").forEach((b) => b.classList.remove("active"));
      page.querySelectorAll(".pixh-gd-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      el(`pixh-gd-panel-${btn.dataset.gdTab}`)?.classList.add("active");
    };
  });

  // Render Moments List (Poster-First Lazy Video: ZERO idle video decoders, max 1 active at a time)
  const renderMomentsList = () => {
    const list = loadLocalMoments(game.id);
    const wrap = el("pixh-gd-moments-list");
    const tabBtn = page.querySelector('[data-gd-tab="moments"]');
    if (tabBtn) tabBtn.textContent = `🎬 Moments (${list.length})`;
    if (!list.length) {
      wrap.innerHTML = `<div class="pixh-gd-card" style="text-align:center;"><p>No moments shared yet for ${esc(game.title)}. Tap above to post your first clip or screenshot!</p></div>`;
      return;
    }
    wrap.innerHTML = list.map((m, idx) => {
      const posterSrc = m.poster || bannerUrl || "";
      const mediaHtml = m.type === "video"
        ? `<div class="pixh-moment-poster-stage" data-play-idx="${idx}">
             ${posterSrc ? `<img class="pixh-moment-poster-img" src="${posterSrc}" alt="Clip preview" loading="lazy" />` : `<div class="pixh-moment-poster-fallback">🎬</div>`}
             <button type="button" class="pixh-moment-play-fab" aria-label="Play clip">▶</button>
           </div>`
        : `<img src="${m.src}" alt="Best Moment" loading="lazy" />`;
      return `
      <div class="pixh-gd-moment-post">
        <div class="pixh-gd-moment-card">
          <div class="pixh-gd-moment-media">
            <span class="pixh-gd-moment-badge">${m.type === "video" ? "🎬 CLIP" : "📸 PHOTO"}</span>
            ${mediaHtml}
          </div>
          <div class="pixh-gd-moment-meta">
            <div class="pixh-gd-moment-author">${esc(m.author || "Player")}</div>
            <div class="pixh-gd-moment-cap">${esc(m.caption || "Best moment on PIXH Games Store")}</div>
          </div>
        </div>
        <div class="pixh-gd-moment-side">
          <button type="button" class="pixh-gd-side-btn${m.liked ? " liked" : ""}" data-like-idx="${idx}">❤️<span>${Number(m.likes || 0)}</span></button>
          <button type="button" class="pixh-gd-side-btn" data-share-idx="${idx}">↗<span>Share</span></button>
        </div>
      </div>`;
    }).join("");

    // Stop any currently playing moment video so only 1 decoder ever runs
    const stopAllMomentVideos = () => {
      wrap.querySelectorAll(".pixh-moment-active-vid").forEach((box) => {
        const v = box.querySelector("video");
        if (v) { try { v.pause(); v.removeAttribute("src"); v.load(); } catch {} }
        const idx = Number(box.dataset.playIdx);
        const item = list[idx];
        const pSrc = item?.poster || bannerUrl || "";
        box.classList.remove("pixh-moment-active-vid");
        box.innerHTML = `${pSrc ? `<img class="pixh-moment-poster-img" src="${pSrc}" alt="Clip preview" loading="lazy" />` : `<div class="pixh-moment-poster-fallback">🎬</div>`}<button type="button" class="pixh-moment-play-fab" aria-label="Play clip">▶</button>`;
      });
    };

    wrap.querySelectorAll(".pixh-moment-poster-stage").forEach((stage) => {
      stage.onclick = () => {
        if (stage.classList.contains("pixh-moment-active-vid")) return;
        const idx = Number(stage.dataset.playIdx);
        const item = list[idx];
        if (!item?.src) return;
        vibrate(8);
        stopAllMomentVideos();
        stage.classList.add("pixh-moment-active-vid");
        stage.innerHTML = `
          <video class="pixh-moment-lite-video" src="${item.src}" playsinline autoplay loop muted></video>
          <button type="button" class="pixh-moment-lite-mute" aria-label="Toggle sound">🔇</button>
        `;
        const vid = stage.querySelector("video");
        const mBtn = stage.querySelector(".pixh-moment-lite-mute");
        if (vid) {
          vid.onerror = () => {
            const pSrc = item.poster || bannerUrl || "";
            stage.classList.remove("pixh-moment-active-vid");
            stage.innerHTML = `${pSrc ? `<img class="pixh-moment-poster-img" src="${pSrc}" alt="Clip expired" />` : ""}<div class="pixh-moment-expired-pill">Clip expired · Record a new highlight</div>`;
          };
          vid.onclick = (e) => {
            e.stopPropagation();
            if (vid.paused) vid.play().catch(() => {});
            else vid.pause();
          };
        }
        if (mBtn && vid) {
          mBtn.onclick = (e) => {
            e.stopPropagation();
            vid.muted = !vid.muted;
            mBtn.textContent = vid.muted ? "🔇" : "🔊";
          };
        }
      };
    });

    wrap.querySelectorAll("[data-like-idx]").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.likeIdx);
        const cur = loadLocalMoments(game.id);
        if (!cur[i]) return;
        cur[i].liked = !cur[i].liked;
        cur[i].likes = Math.max(0, Number(cur[i].likes || 0) + (cur[i].liked ? 1 : -1));
        saveLocalMoments(game.id, cur);
        renderMomentsList();
      };
    });
    wrap.querySelectorAll("[data-share-idx]").forEach((b) => {
      b.onclick = async () => {
        const txt = `Check out this Best Moment from ${game.title} on PIXH GAMES STORE! https://pixh-game-hub.pixhstudio.workers.dev/#games`;
        try {
          if (Plugins.Share?.share) await Plugins.Share.share({ title: game.title, text: txt });
          else if (navigator.share) await navigator.share({ title: game.title, text: txt });
        } catch {}
      };
    });
  };
  renderMomentsList();

  // Upload Photo/Video Moment (Stage 1 local preview; Stage 3 syncs to R2/Cloudinary)
  const fileInp = el("pixh-gd-moment-file");
  el("pixh-gd-post-moment").onclick = () => fileInp.click();
  fileInp.onchange = () => {
    const f = fileInp.files?.[0];
    if (!f) return;
    const isVid = f.type.startsWith("video/");
    const reader = new FileReader();
    reader.onload = () => {
      const playerName = localStorage.getItem("pixh_player_name") || "PIXH Player";
      const cur = loadLocalMoments(game.id);
      cur.unshift({
        type: isVid ? "video" : "photo",
        src: isVid ? URL.createObjectURL(f) : String(reader.result || ""),
        author: `@${playerName}`,
        caption: `Shared from ${game.title}`,
        likes: 1,
        liked: true,
        at: Date.now()
      });
      saveLocalMoments(game.id, cur);
      renderMomentsList();
    };
    if (isVid) {
      const playerName = localStorage.getItem("pixh_player_name") || "PIXH Player";
      const cur = loadLocalMoments(game.id);
      cur.unshift({
        type: "video",
        src: URL.createObjectURL(f),
        author: `@${playerName}`,
        caption: `Gameplay clip from ${game.title}`,
        likes: 1,
        liked: true,
        at: Date.now()
      });
      saveLocalMoments(game.id, cur);
      renderMomentsList();
    } else {
      reader.readAsDataURL(f);
    }
    fileInp.value = "";
  };

  // Ratings & Reviews
  let pickedStars = 5;
  const starBtns = page.querySelectorAll("#pixh-gd-star-pick button");
  starBtns.forEach((b) => {
    b.onclick = () => {
      pickedStars = Number(b.dataset.star || 5);
      starBtns.forEach((s) => s.classList.toggle("on", Number(s.dataset.star) <= pickedStars));
    };
  });

  const renderReviewsList = () => {
    const list = loadLocalReviews(game.id);
    const wrap = el("pixh-gd-reviews-list");
    const tabBtn = page.querySelector('[data-gd-tab="reviews"]');
    if (tabBtn) tabBtn.textContent = `⭐ Reviews (${list.length})`;
    if (!list.length) {
      wrap.innerHTML = `<p style="text-align:center;">Be the first player to review ${esc(game.title)}!</p>`;
      return;
    }
    wrap.innerHTML = list.map((r) => `
      <div class="pixh-gd-rev-item">
        <div class="pixh-gd-rev-top">
          <span>${esc(r.author || "Player")}</span>
          <span style="color:#f59e0b;">${"★".repeat(Math.max(1, Math.min(5, Number(r.stars || 5))))}</span>
        </div>
        <p>${esc(r.text || "")}</p>
      </div>
    `).join("");
  };
  renderReviewsList();

  el("pixh-gd-rev-submit").onclick = () => {
    const inp = el("pixh-gd-rev-input");
    const txt = (inp.value || "").trim();
    if (!txt) return;
    const playerName = localStorage.getItem("pixh_player_name") || "PIXH Player";
    const cur = loadLocalReviews(game.id);
    cur.unshift({ author: `@${playerName}`, stars: pickedStars, text: txt, at: Date.now() });
    saveLocalReviews(game.id, cur);
    inp.value = "";
    renderReviewsList();
  };
}

// === FLOATING POST-QUIT RECORD/CLIP POPUP + 5–10 MIN HYPE REMINDER ===
function closePostQuitPopup() {
  const p = el("pixh-quit-popup");
  if (!p || p.classList.contains("hidden")) return;
  p.classList.remove("is-open");
  p.classList.add("is-closing");
  clearTimeout(window.__pixhQpCloseTimer);
  window.__pixhQpCloseTimer = setTimeout(() => {
    const vid = p.querySelector("video");
    if (vid) { try { vid.pause(); } catch {} }
    p.classList.remove("is-closing");
    p.classList.add("hidden");
  }, 220);
}

async function schedulePixhHypeReminder(recordInfo) {
  const delayMin = 5 + Math.floor(Math.random() * 6); // 5 to 10 minutes
  const lines = [
    `Still glowing from that ${recordInfo.score.toLocaleString()} run? 👑 Not everyone crushes ${recordInfo.title} like you just did—flex your moment in 1 tap!`,
    `Okay legend, we saved your highlight 🔥 Your new record in ${recordInfo.title} is ready to drop on your status!`,
    `Most players dream of that score ✨ Your PIXH highlight from ${recordInfo.title} is waiting whenever you want the spotlight.`
  ];
  const body = lines[Math.floor(Math.random() * lines.length)];
  try {
    const LN = window.Capacitor?.Plugins?.LocalNotifications;
    if (LN) {
      const perm = await LN.requestPermissions();
      if (perm?.display === "granted") {
        await LN.schedule({
          notifications: [{
            id: Math.floor(Date.now() % 100000),
            title: "Your PIXH Record is Waiting 👑",
            body,
            schedule: { at: new Date(Date.now() + delayMin * 60 * 1000) }
          }]
        });
      }
    }
  } catch {}
  localStorage.setItem("pixh_pending_hype_record", JSON.stringify({ ...recordInfo, remindAt: Date.now() + delayMin * 60 * 1000 }));
}

function checkAndShowPostQuitPopup(clipInfo) {
  const rec = window.__pixhSessionRecordHit;
  window.__pixhSessionRecordHit = null;
  if (!rec && !clipInfo) return;

  const gameId = (rec && rec.gameId) || (clipInfo && clipInfo.gameId) || "";
  const title = (rec && rec.title) || (clipInfo && clipInfo.title) || "PIXH Games";
  const score = (rec && Number(rec.score || 0)) || Number(localStorage.getItem(`pixh_pb_${gameId}`) || 0);
  const rank = Number(localStorage.getItem(`pixh_rank_${gameId}`) || 0);

  let pop = el("pixh-quit-popup");
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "pixh-quit-popup";
    pop.className = "pixh-qp-backdrop hidden";
    document.body.appendChild(pop);
  }

  const isRecord = !!rec;
  const hasClip = !!(clipInfo && clipInfo.url);
  const badgeText = isRecord
    ? `🏆 NEW PERSONAL BEST`
    : `✨ HIGHLIGHT CAPTURED`;
  const headline = isRecord && hasClip
    ? "New Record — Caught on Tape."
    : hasClip
      ? "Clean Run. Highlight Ready."
      : "New Personal Best!";
  const statLine = [
    score > 0 ? `PB ${score.toLocaleString()}` : "",
    rank > 0 ? `#${rank} Global` : "",
    title
  ].filter(Boolean).join(" · ");

  const savedFramePref = (typeof pixhGetBorderStylePref === "function") ? pixhGetBorderStylePref() : "auto";
  const autoThemeKey = /(cyber|neon|synth|space|laser|drift|retro)/i.test(title) ? "neon"
    : /(emerald|sail|ocean|jungle|forest|island|green)/i.test(title) ? "emerald"
    : /(shadow|stealth|ops|ninja|dark|sniper)/i.test(title) ? "stealth" : "arctic";
  const activeFrameKey = savedFramePref === "auto" ? autoThemeKey : savedFramePref;
  const durSec = Math.max(1, Math.round((clipInfo?.durationMs || 1000) / 1000));
  const durLabel = `${String(Math.floor(durSec / 60)).padStart(2, "0")}:${String(durSec % 60).padStart(2, "0")}`;
  const playerHandle = `@${(localStorage.getItem("pixh_player_name") || "PIXH_Player").replace(/^@/, "")}`;

  const mediaBlock = hasClip ? `
    <div class="pixh-qp-frame-preview" id="pixh-qp-stage" data-frame-theme="${activeFrameKey}">
      <div class="pixh-qp-frame-head">
        <div class="pixh-qp-frame-brand">
          <svg class="pixh-qp-app-logo" viewBox="0 0 268 72" fill="currentColor" aria-label="PIXH">
            <path class="p-accent" d="M 0 0 H 40 A 22 22 0 0 1 40 44 H 12 V 72 H 0 V 32 H 40 A 10 10 0 0 0 40 12 H 0 Z"/>
            <rect x="84" y="0" width="12" height="72"/>
            <path d="M 118 0 H 133 L 184 72 H 169 Z"/>
            <path d="M 118 72 H 133 L 154 42 L 146.5 31.5 Z"/>
            <path d="M 169 0 H 184 L 164 28 L 156.5 17.5 Z"/>
            <rect x="206" y="0" width="12" height="72"/>
            <rect x="256" y="0" width="12" height="72"/>
            <rect x="206" y="30" width="62" height="12"/>
          </svg>
          <span class="pixh-qp-frame-title">${esc(title)}</span>
        </div>
        <span class="pixh-qp-frame-dur">${durLabel} · ${(clipInfo.ext || "mp4").toUpperCase()}</span>
      </div>
      <div class="pixh-qp-stage">
        <video id="pixh-qp-video" src="${clipInfo.url}" ${clipInfo.poster ? `poster="${clipInfo.poster}"` : ""} playsinline autoplay loop muted preload="metadata"></video>
        <button type="button" class="pixh-qp-mute-btn" id="pixh-qp-mute" aria-label="Toggle sound">🔇</button>
      </div>
      <div class="pixh-qp-frame-foot">
        <span class="pixh-qp-frame-handle">${esc(playerHandle)}</span>
        <span class="pixh-qp-frame-promo">PIXH GAMES STORE</span>
      </div>
    </div>
    <div class="pixh-qp-theme-strip" id="pixh-qp-theme-strip" aria-label="Live Frame Theme">
      <span class="pixh-qp-theme-lbl">FRAME</span>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="clean">⚡ Clean</button>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="auto">✨ Auto</button>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="arctic">Arctic</button>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="neon">Neon</button>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="emerald">Emerald</button>
      <button type="button" class="pixh-qp-theme-chip" data-fstyle="stealth">Stealth</button>
    </div>` : `
    <div class="pixh-qp-trophy-banner">
      <span class="pixh-qp-float-badge">${badgeText}</span>
      <div class="pixh-qp-trophy-score">${score.toLocaleString()}</div>
      <div class="pixh-qp-trophy-sub">${esc(title)}${rank > 0 ? ` · #${rank} Global` : ""}</div>
    </div>`;

  pop.innerHTML = `
    <div class="pixh-qp-sheet" role="dialog" aria-modal="true" aria-label="${esc(headline)}">
      <div class="pixh-qp-toprow">
        <div class="pixh-qp-copy">
          <div class="pixh-qp-title">${headline}</div>
          <div class="pixh-qp-sub">${esc(statLine)}</div>
        </div>
        <button type="button" class="pixh-qp-close" id="pixh-qp-close" aria-label="Dismiss">×</button>
      </div>
      ${mediaBlock}
      <div class="pixh-qp-actions">
        ${hasClip
          ? `<button type="button" class="pixh-qp-hero-cta" id="pixh-qp-share-clip">↗ Share Highlight</button>
             <div class="pixh-qp-sub-row">
               <button type="button" class="pixh-qp-pill-btn" id="pixh-qp-save-clip"><span>⬇</span>Save</button>
               <button type="button" class="pixh-qp-pill-btn" id="pixh-qp-post-clip"><span>🎬</span>Moments</button>
               <button type="button" class="pixh-qp-pill-btn" id="pixh-qp-later"><span>⏰</span>Later</button>
             </div>`
          : `<button type="button" class="pixh-qp-hero-cta" id="pixh-qp-share">↗ Share Rank Card</button>
             <div class="pixh-qp-sub-row two-col">
               <button type="button" class="pixh-qp-pill-btn" id="pixh-qp-detail"><span>🎮</span>Game Page</button>
               <button type="button" class="pixh-qp-pill-btn" id="pixh-qp-later"><span>⏰</span>Remind Later</button>
             </div>`}
      </div>
    </div>
  `;

  clearTimeout(window.__pixhQpCloseTimer);
  pop.classList.remove("hidden", "is-closing", "is-open");
  requestAnimationFrame(() => requestAnimationFrame(() => pop.classList.add("is-open")));

  pop.onclick = (e) => { if (e.target === pop) closePostQuitPopup(); };
  el("pixh-qp-close").onclick = () => { vibrate(8); closePostQuitPopup(); };

  const vid = el("pixh-qp-video");
  const muteBtn = el("pixh-qp-mute");
  if (vid) {
    vid.onclick = () => {
      if (vid.paused) vid.play().catch(() => {});
      else vid.pause();
    };
  }
  if (muteBtn && vid) {
    muteBtn.onclick = (e) => {
      e.stopPropagation();
      vid.muted = !vid.muted;
      muteBtn.textContent = vid.muted ? "🔇" : "🔊";
    };
  }

  let selectedThemeKey = activeFrameKey;
  const qpThemeStrip = el("pixh-qp-theme-strip");
  const qpStage = el("pixh-qp-stage");
  if (qpThemeStrip && qpStage) {
    const curPref = savedFramePref;
    qpThemeStrip.querySelectorAll(".pixh-qp-theme-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.fstyle === curPref);
      chip.onclick = () => {
        vibrate(8);
        const val = chip.dataset.fstyle || "auto";
        if (typeof pixhSetBorderStylePref === "function") pixhSetBorderStylePref(val);
        qpThemeStrip.querySelectorAll(".pixh-qp-theme-chip").forEach((c) => c.classList.toggle("active", c === chip));
        selectedThemeKey = val === "auto" ? autoThemeKey : val;
        qpStage.setAttribute("data-frame-theme", selectedThemeKey);
      };
    });
  }

  const getExportClip = async (btnEl, defaultLabel) => {
    if (!hasClip) return null;
    if (selectedThemeKey === "clean") return clipInfo;
    if (btnEl) { btnEl.disabled = true; btnEl.textContent = "Applying frame… 0%"; }
    try {
      const baked = await pixhBakeThemedClip(clipInfo, selectedThemeKey, (pct) => {
        if (btnEl) btnEl.textContent = `Applying frame… ${pct}%`;
      });
      return baked || clipInfo;
    } finally {
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = defaultLabel; }
    }
  };

  if (el("pixh-qp-share")) {
    el("pixh-qp-share").onclick = () => {
      vibrate(10);
      closePostQuitPopup();
      if (typeof openRankShareModal === "function") openRankShareModal({ gameId, rank, score });
    };
  }
  if (el("pixh-qp-detail")) {
    el("pixh-qp-detail").onclick = () => {
      vibrate(8);
      closePostQuitPopup();
      const g = (storeData?.games || []).find((x) => x.id === gameId);
      if (g) openGameDetail(g);
    };
  }
  if (hasClip && el("pixh-qp-save-clip")) {
    const svb = el("pixh-qp-save-clip");
    svb.onclick = async () => {
      vibrate(10);
      const out = await getExportClip(svb, "⬇ Save");
      if (out) pixhRecSaveClipToDevice(out);
    };
  }
  if (hasClip && el("pixh-qp-share-clip")) {
    const sb = el("pixh-qp-share-clip");
    sb.onclick = async () => {
      vibrate(12);
      const out = await getExportClip(sb, "↗ Share Highlight");
      if (out) pixhRecShareClipNative(out);
    };
  }
  if (hasClip && el("pixh-qp-post-clip")) {
    el("pixh-qp-post-clip").onclick = () => {
      vibrate(12);
      pixhRecPostClipToMoments(clipInfo);
      closePostQuitPopup();
      const g = (storeData?.games || []).find((x) => x.id === gameId);
      if (g) openGameDetail(g);
    };
  }
  if (el("pixh-qp-later")) {
    el("pixh-qp-later").onclick = () => {
      vibrate(8);
      closePostQuitPopup();
      schedulePixhHypeReminder({ gameId, title, score });
    };
  }
}


function showToast(msg, durationMs = 2400) {
  if (!msg) return;
  let t = el("pixh-quick-toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "pixh-quick-toast";
    t.style.cssText = "position:fixed;left:50%;bottom:max(24px,env(safe-area-inset-bottom));transform:translate(-50%,16px);z-index:160;padding:10px 16px;border-radius:999px;background:rgba(10,18,34,0.86);color:#f8fafc;border:1px solid rgba(255,255,255,0.22);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);font-size:12.5px;font-weight:800;letter-spacing:0.01em;box-shadow:0 10px 28px rgba(0,0,0,0.34);opacity:0;pointer-events:none;transition:opacity 0.22s ease,transform 0.26s cubic-bezier(0.22,1,0.36,1);max-width:88vw;text-align:center;";
    document.body.appendChild(t);
  }
  t.textContent = String(msg);
  clearTimeout(window.__pixhToastTimer);
  requestAnimationFrame(() => {
    t.style.opacity = "1";
    t.style.transform = "translate(-50%,0)";
  });
  window.__pixhToastTimer = setTimeout(() => {
    t.style.opacity = "0";
    t.style.transform = "translate(-50%,14px)";
  }, durationMs);
}

// === STAGE 2: IN-GAME CANVAS SCREEN RECORDER + AUTO GAME-THEME GEOMETRIC PIXH BORDER ===
const PIXH_REC_THEMES = {
  arctic:  { bgTop: "#040b18", bgBot: "#08172e", accent: "#00f5ff", accent2: "#3b82f6", text: "#eef6ff", bezel: "rgba(0, 245, 255, 0.32)" },
  neon:    { bgTop: "#09041a", bgBot: "#150a2e", accent: "#c084fc", accent2: "#00f5ff", text: "#f5f3ff", bezel: "rgba(192, 132, 252, 0.36)" },
  emerald: { bgTop: "#031614", bgBot: "#062b26", accent: "#10b981", accent2: "#34d399", text: "#ecfdf5", bezel: "rgba(16, 185, 129, 0.34)" },
  ember:   { bgTop: "#1a0706", bgBot: "#2b0d09", accent: "#fb923c", accent2: "#f43f5e", text: "#fff7ed", bezel: "rgba(251, 146, 60, 0.34)" },
  stealth: { bgTop: "#090d14", bgBot: "#111827", accent: "#e2e8f0", accent2: "#38bdf8", text: "#f8fafc", bezel: "rgba(226, 232, 240, 0.24)" }
};

function pixhGetBorderStylePref() {
  try { return localStorage.getItem("pixh_rec_border_style") || "auto"; } catch { return "auto"; }
}
function pixhSetBorderStylePref(val) {
  try { localStorage.setItem("pixh_rec_border_style", val || "auto"); } catch {}
}

function pixhResolveGameBorderTheme(game) {
  const pref = pixhGetBorderStylePref();
  if (pref !== "auto" && PIXH_REC_THEMES[pref]) return PIXH_REC_THEMES[pref];
  const hay = `${game?.id || ""} ${game?.title || ""} ${game?.category || ""} ${(game?.tags || []).join(" ")} ${game?.theme || ""}`.toLowerCase();
  if (/(cyber|neon|synth|space|laser|drift|retro)/.test(hay)) return PIXH_REC_THEMES.neon;
  if (/(emerald|sail|ocean|jungle|forest|island|green)/.test(hay)) return PIXH_REC_THEMES.emerald;
  if (/(fire|lava|volcano|boss|battle|combat|war|flame)/.test(hay)) return PIXH_REC_THEMES.ember;
  if (/(shadow|stealth|ops|ninja|dark|sniper)/.test(hay)) return PIXH_REC_THEMES.stealth;
  return PIXH_REC_THEMES.arctic;
}

function pixhDrawWordmarkOnCanvas(ctx, x, y, scale, accentColor, mainColor) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  // Exact official PIXH GAMES STORE app logo paths (viewBox 0 0 268 72)
  ctx.fillStyle = accentColor || "#00f5ff";
  ctx.fill(new Path2D("M 0 0 H 40 A 22 22 0 0 1 40 44 H 12 V 72 H 0 V 32 H 40 A 10 10 0 0 0 40 12 H 0 Z"));
  ctx.fillStyle = mainColor || "#ffffff";
  ctx.fillRect(84, 0, 12, 72);
  ctx.fill(new Path2D("M 118 0 H 133 L 184 72 H 169 Z"));
  ctx.fill(new Path2D("M 118 72 H 133 L 154 42 L 146.5 31.5 Z"));
  ctx.fill(new Path2D("M 169 0 H 184 L 164 28 L 156.5 17.5 Z"));
  ctx.fillRect(206, 0, 12, 72);
  ctx.fillRect(256, 0, 12, 72);
  ctx.fillRect(206, 30, 62, 12);
  ctx.restore();
}

// Binary ISO-BMFF MP4 duration patcher: fixes Android WebView MediaRecorder 0:00 / 0:01 bug in WhatsApp & Gallery (<1ms)
function pixhPatchMp4Duration(arrayBuffer, durationMs) {
  try {
    const durSec = Math.max(1, Number(durationMs || 0) / 1000);
    const bytes = new Uint8Array(arrayBuffer);
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const readType = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
    let movieTimescale = 1000;

    const writeU64 = (offset, val) => {
      const hi = Math.floor(val / 4294967296);
      const lo = Math.floor(val % 4294967296);
      dv.setUint32(offset, hi, false);
      dv.setUint32(offset + 4, lo, false);
    };

    const walk = (start, end) => {
      let pos = start;
      while (pos + 8 <= end) {
        let size = dv.getUint32(pos, false);
        const type = readType(pos + 4);
        if (size === 0) size = end - pos;
        if (size < 8 || pos + size > end) break;

        if (type === "moov" || type === "trak" || type === "mdia" || type === "mvex") {
          walk(pos + 8, pos + size);
        } else if (type === "mvhd" && size >= 28) {
          const ver = bytes[pos + 8];
          if (ver === 0) {
            movieTimescale = dv.getUint32(pos + 20, false) || 1000;
            dv.setUint32(pos + 24, Math.round(durSec * movieTimescale), false);
          } else if (ver === 1 && size >= 40) {
            movieTimescale = dv.getUint32(pos + 28, false) || 1000;
            writeU64(pos + 32, Math.round(durSec * movieTimescale));
          }
        } else if (type === "mehd" && size >= 16) {
          const ver = bytes[pos + 8];
          if (ver === 0) dv.setUint32(pos + 12, Math.round(durSec * movieTimescale), false);
          else if (ver === 1 && size >= 20) writeU64(pos + 12, Math.round(durSec * movieTimescale));
        } else if (type === "tkhd" && size >= 32) {
          const ver = bytes[pos + 8];
          if (ver === 0) dv.setUint32(pos + 28, Math.round(durSec * movieTimescale), false);
          else if (ver === 1 && size >= 44) writeU64(pos + 36, Math.round(durSec * movieTimescale));
        } else if (type === "mdhd" && size >= 28) {
          const ver = bytes[pos + 8];
          if (ver === 0) {
            const ts = dv.getUint32(pos + 20, false) || movieTimescale;
            dv.setUint32(pos + 24, Math.round(durSec * ts), false);
          } else if (ver === 1 && size >= 40) {
            const ts = dv.getUint32(pos + 28, false) || movieTimescale;
            writeU64(pos + 32, Math.round(durSec * ts));
          }
        }
        pos += size;
      }
    };

    walk(0, bytes.length);
    return bytes.buffer;
  } catch {
    return arrayBuffer;
  }
}

// Post-record theme baker: applies the chosen theme & exact PIXH app logo onto raw gameplay ONLY when exporting with a frame
async function pixhBakeThemedClip(clipInfo, themeKey, onProgress) {
  if (!clipInfo || !clipInfo.url) return clipInfo;
  if (!themeKey || themeKey === "clean") return clipInfo;

  clipInfo.bakedCache = clipInfo.bakedCache || {};
  if (clipInfo.bakedCache[themeKey]) return clipInfo.bakedCache[themeKey];

  const th = PIXH_REC_THEMES[themeKey] || PIXH_REC_THEMES.arctic;
  const srcVid = document.createElement("video");
  srcVid.src = clipInfo.url;
  srcVid.muted = true;
  srcVid.playsInline = true;

  await new Promise((resolve, reject) => {
    srcVid.onloadedmetadata = resolve;
    srcVid.onerror = reject;
    setTimeout(reject, 4000);
  });

  const vw0 = Math.max(1, srcVid.videoWidth || 540);
  const vh0 = Math.max(1, srcVid.videoHeight || 960);
  const isPortrait = vh0 >= vw0;
  const W = isPortrait ? 540 : 960;
  const H = isPortrait ? 960 : 540;

  const comp = document.createElement("canvas");
  comp.width = W;
  comp.height = H;
  const ctx = comp.getContext("2d", { alpha: false });
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, th.bgTop);
  bgGrad.addColorStop(1, th.bgBot);

  const playerHandle = `@${(localStorage.getItem("pixh_player_name") || "PIXH_Player").replace(/^@/, "")}`;
  const gameTitle = String(clipInfo.title || "PIXH GAME").toUpperCase().slice(0, 24);
  const totalSec = Math.max(1, Math.round((clipInfo.durationMs || (srcVid.duration * 1000) || 3000) / 1000));

  const padX = isPortrait ? 14 : 18;
  const topBar = isPortrait ? 58 : 44;
  const botBar = isPortrait ? 42 : 36;
  const maxW = W - padX * 2;
  const maxH = H - topBar - botBar;
  const scale = Math.min(maxW / vw0, maxH / vh0);
  const vw = Math.round(vw0 * scale);
  const vh = Math.round(vh0 * scale);
  const vx = Math.round((W - vw) / 2);
  const vy = Math.round(topBar + (maxH - vh) / 2);
  const cut = 12;

  const drawBakeFrame = () => {
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
    ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
    ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
    ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
    ctx.closePath();
    ctx.clip();
    try { ctx.drawImage(srcVid, vx, vy, vw, vh); } catch {}
    ctx.restore();

    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(vx + cut, vy); ctx.lineTo(vx + vw - cut, vy);
    ctx.lineTo(vx + vw, vy + cut); ctx.lineTo(vx + vw, vy + vh - cut);
    ctx.lineTo(vx + vw - cut, vy + vh); ctx.lineTo(vx + cut, vy + vh);
    ctx.lineTo(vx, vy + vh - cut); ctx.lineTo(vx, vy + cut);
    ctx.closePath();
    ctx.stroke();

    // Exact official PIXH app logo
    pixhDrawWordmarkOnCanvas(ctx, padX, isPortrait ? 15 : 11, isPortrait ? 0.28 : 0.25, th.accent, th.text);
    ctx.fillStyle = th.text;
    ctx.font = `800 ${isPortrait ? 13 : 12.5}px Inter, system-ui, sans-serif`;
    ctx.fillText(gameTitle, padX + (isPortrait ? 86 : 78), isPortrait ? 31 : 25);

    const curS = Math.min(totalSec, Math.floor(srcVid.currentTime || 0));
    const tStr = `${String(Math.floor(curS / 60)).padStart(2, "0")}:${String(curS % 60).padStart(2, "0")}`;
    ctx.font = "800 11px Inter, system-ui, sans-serif";
    const tw = ctx.measureText(tStr).width + 20;
    const bx = W - padX - tw, by = isPortrait ? 15 : 10;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(bx, by, tw, 22, 99);
    else ctx.rect(bx, by, tw, 22);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillText(tStr, bx + 10, by + 15);

    const footY = H - (isPortrait ? 15 : 13);
    ctx.fillStyle = th.accent;
    ctx.font = `700 ${isPortrait ? 12.5 : 11.5}px Inter, system-ui, sans-serif`;
    ctx.fillText(playerHandle, padX + 2, footY);
    const promo = "PIXH GAMES STORE";
    ctx.fillStyle = "rgba(238,246,255,0.74)";
    ctx.font = "700 11px Inter, system-ui, sans-serif";
    ctx.fillText(promo, W - padX - ctx.measureText(promo).width - 2, footY);
  };

  srcVid.currentTime = 0;
  await srcVid.play();
  drawBakeFrame();

  const outStream = comp.captureStream(24);
  const mime = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=h264",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm"
  ].find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || "";

  const chunks = [];
  const mr = mime
    ? new MediaRecorder(outStream, { mimeType: mime, videoBitsPerSecond: 1800000 })
    : new MediaRecorder(outStream);
  mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

  const startMs = Date.now();
  let baking = true;
  let rafId = null;
  let lastDraw = 0;
  const loop = (now) => {
    if (!baking) return;
    rafId = requestAnimationFrame(loop);
    if (lastDraw && (now - lastDraw) < 40) return;
    lastDraw = now;
    drawBakeFrame();
    if (typeof onProgress === "function") {
      const pct = Math.min(99, Math.round(((srcVid.currentTime || 0) / Math.max(0.5, totalSec)) * 100));
      onProgress(pct);
    }
  };
  rafId = requestAnimationFrame(loop);
  mr.start();

  const bakedBlob = await new Promise((resolve) => {
    const finish = () => {
      if (!baking) return;
      baking = false;
      if (rafId) cancelAnimationFrame(rafId);
      try { srcVid.pause(); } catch {}
      try { mr.stop(); } catch { resolve(null); }
    };
    mr.onstop = async () => {
      try {
        const finalMime = (mr.mimeType || mime || "video/mp4").split(";")[0];
        let rawBlob = new Blob(chunks, { type: finalMime });
        if (finalMime.includes("mp4")) {
          const buf = await rawBlob.arrayBuffer();
          const patched = pixhPatchMp4Duration(buf, clipInfo.durationMs || (Date.now() - startMs));
          rawBlob = new Blob([patched], { type: finalMime });
        }
        resolve(rawBlob);
      } catch {
        resolve(null);
      }
    };
    srcVid.onended = finish;
    setTimeout(finish, Math.min(65000, (totalSec + 3) * 1000));
  });

  if (!bakedBlob || bakedBlob.size === 0) return clipInfo;
  const finalMime = String(bakedBlob.type || "video/mp4").split(";")[0];
  const ext = finalMime.includes("mp4") ? "mp4" : "webm";
  const bakedInfo = {
    ...clipInfo,
    blob: bakedBlob,
    url: URL.createObjectURL(bakedBlob),
    mimeType: finalMime,
    ext,
    sizeMb: (bakedBlob.size / (1024 * 1024)).toFixed(2),
    cacheUri: null,
    nativeUri: null
  };
  clipInfo.bakedCache[themeKey] = bakedInfo;
  return bakedInfo;
}

const pixhRecState = {
  active: false,
  mode: null,
  bridgeReady: false,
  pendingAutoStart: false,
  pendingClip: null,
  startTimeout: null,
  game: null,
  recorder: null,
  chunks: [],
  rafId: null,
  startMs: 0,
  compCanvas: null,
  compCtx: null,
  displayStream: null,
  displayVideo: null,
  lastClipUrl: null,
  stopPromiseResolve: null
};

function pixhFinalizeClipBlob(game, blob, durationMs) {
  if (!blob || blob.size === 0) {
    // Capture lightweight 320px JPEG poster asynchronously so Moments tab never mounts idle <video> decoders
  try {
    const pv = document.createElement("video");
    pv.src = url;
    pv.muted = true;
    pv.playsInline = true;
    pv.onloadeddata = () => {
      try {
        const w = Math.min(360, pv.videoWidth || 320);
        const h = Math.round(w * ((pv.videoHeight || 180) / Math.max(1, pv.videoWidth || 320)));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        c.getContext("2d").drawImage(pv, 0, 0, w, h);
        clipInfo.poster = c.toDataURL("image/jpeg", 0.62);
      } catch {}
      pv.removeAttribute("src"); pv.load();
    };
  } catch {}
  if (pixhRecState.stopPromiseResolve) {
      const fn = pixhRecState.stopPromiseResolve;
      pixhRecState.stopPromiseResolve = null;
      fn(null);
    }
    return;
  }
  if (pixhRecState.lastClipUrl) {
    try { URL.revokeObjectURL(pixhRecState.lastClipUrl); } catch {}
  }
  const url = URL.createObjectURL(blob);
  pixhRecState.lastClipUrl = url;
  const mimeType = String(blob.type || "video/mp4").split(";")[0];
  const ext = mimeType.includes("mp4") ? "mp4" : "webm";
  const clipInfo = {
    gameId: game?.id || "pixh",
    title: game?.title || "PIXH Game",
    blob,
    url,
    mimeType,
    ext,
    durationMs: Math.max(1000, Number(durationMs || 0) || (Date.now() - (pixhRecState.startMs || Date.now()))),
    sizeMb: (blob.size / (1024 * 1024)).toFixed(2),
    createdAt: Date.now()
  };
  if (pixhRecState.stopPromiseResolve) {
    const fn = pixhRecState.stopPromiseResolve;
    pixhRecState.stopPromiseResolve = null;
    pixhRecState.pendingClip = null;
    fn(clipInfo);
  } else {
    pixhRecState.pendingClip = clipInfo;
    showToast?.("Highlight saved! Exit game to preview & share.");
  }
}

function pixhBindRecBridgeListener() {
  if (window.__pixhRecBridgeListenerBound) return;
  window.__pixhRecBridgeListenerBound = true;
  window.addEventListener("message", (event) => {
    const d = event && event.data;
    if (!d || typeof d !== "object" || typeof d.type !== "string" || !d.type.startsWith("PIXH_REC_")) return;

    if (d.type === "PIXH_REC_BRIDGE_READY") {
      pixhRecState.bridgeReady = true;
      if (pixhRecState.pendingAutoStart && pixhRecState.game && window.__pixhActiveGameId === pixhRecState.game.id && !pixhRecState.active) {
        pixhRecState.pendingAutoStart = false;
        const g = pixhRecState.game;
        setTimeout(() => {
          if (window.__pixhActiveGameId === g.id && !pixhRecState.active) pixhRecStart(g);
        }, 400);
      }
      return;
    }

    if (d.type === "PIXH_REC_STARTED") {
      if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
      pixhRecState.mode = "bridge";
      pixhRecState.active = true;
      pixhRecState.startMs = Date.now();
      updatePixhRecHudUI();
      return;
    }

    if (d.type === "PIXH_REC_RESULT") {
      if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
      pixhRecState.active = false;
      pixhRecState.mode = null;
      updatePixhRecHudUI();
      try {
        const mime = String(d.mimeType || "video/mp4").split(";")[0];
        const durMs = Math.max(1000, Number(d.durationMs || 0) || (Date.now() - (pixhRecState.startMs || Date.now())));
        const finalBuf = mime.includes("mp4") ? pixhPatchMp4Duration(d.buffer, durMs) : d.buffer;
        const blob = new Blob([finalBuf], { type: mime });
        pixhFinalizeClipBlob(pixhRecState.game || { id: d.gameId, title: d.title }, blob, durMs);
      } catch {
        if (pixhRecState.stopPromiseResolve) {
          const fn = pixhRecState.stopPromiseResolve;
          pixhRecState.stopPromiseResolve = null;
          fn(null);
        }
      }
      return;
    }

    if (d.type === "PIXH_REC_STOPPED_EMPTY") {
      if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
      pixhRecState.active = false;
      pixhRecState.mode = null;
      updatePixhRecHudUI();
      if (pixhRecState.stopPromiseResolve) {
        const fn = pixhRecState.stopPromiseResolve;
        pixhRecState.stopPromiseResolve = null;
        const clip = pixhRecState.pendingClip;
        pixhRecState.pendingClip = null;
        fn(clip || null);
      }
      return;
    }

    if (d.type === "PIXH_REC_ERROR") {
      if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
      pixhRecState.active = false;
      pixhRecState.mode = null;
      updatePixhRecHudUI();
      showToast?.(d.reason || "Could not start recording for this game.");
      if (pixhRecState.stopPromiseResolve) {
        const fn = pixhRecState.stopPromiseResolve;
        pixhRecState.stopPromiseResolve = null;
        const clip = pixhRecState.pendingClip;
        pixhRecState.pendingClip = null;
        fn(clip || null);
      }
    }
  });
}

function ensurePixhPlayerRecHud() {
  pixhBindRecBridgeListener();
  const player = el("player");
  if (!player) return null;
  let hud = el("pixh-player-rec-hud");
  if (!hud) {
    hud = document.createElement("div");
    hud.id = "pixh-player-rec-hud";
    hud.className = "pixh-player-rec-hud";
    hud.innerHTML = `
      <button type="button" class="pixh-rec-dot-btn" id="pixh-rec-fab" aria-label="Toggle gameplay recording" title="Tap to record / stop">
        <span class="pixh-rec-tiny-dot"></span>
      </button>
    `;
    player.appendChild(hud);
    el("pixh-rec-fab").onclick = () => {
      vibrate(10);
      if (pixhRecState.active) pixhRecStopInternal(false);
      else pixhRecStart(pixhRecState.game);
    };
  }
  let endBtn = el("pixh-player-end-btn");
  if (!endBtn) {
    endBtn = document.createElement("button");
    endBtn.type = "button";
    endBtn.id = "pixh-player-end-btn";
    endBtn.className = "pixh-player-end-btn";
    endBtn.setAttribute("aria-label", "End game");
    endBtn.innerHTML = `<span class="x">✕</span><span>End</span>`;
    player.appendChild(endBtn);
    endBtn.onclick = () => {
      vibrate(10);
      closeGame();
    };
  }
  return hud;
}

function updatePixhRecHudUI() {
  const fab = el("pixh-rec-fab");
  if (!fab) return;
  fab.classList.toggle("recording", pixhRecState.active);
  fab.setAttribute("aria-pressed", pixhRecState.active ? "true" : "false");
}

function findGameSourceCanvas() {
  try {
    const frame = el("game-frame");
    const doc = frame?.contentDocument;
    if (!doc) return null;
    const canvases = Array.from(doc.querySelectorAll("canvas")).filter((c) => c.dataset.pixhComp !== "1");
    if (!canvases.length) return null;
    canvases.sort((a, b) => (b.width * b.height) - (a.width * a.height));
    return canvases[0];
  } catch {
    return null;
  }
}

async function pixhRecStartDirect(game, sourceCanvas, displayStream) {
  if (typeof MediaRecorder === "undefined") {
    showToast?.("Screen recording is not supported on this device browser.");
    return;
  }
  const stream = displayStream || (sourceCanvas && typeof sourceCanvas.captureStream === "function" ? sourceCanvas.captureStream(24) : null);
  if (!stream) {
    showToast?.("Could not capture game screen on this device.");
    return;
  }
  pixhRecState.mode = "direct";
  pixhRecState.displayStream = stream;
  pixhRecState.chunks = [];
  pixhRecState.startMs = Date.now();
  pixhRecState.active = true;
  updatePixhRecHudUI();

  try {
    const mime = [
      "video/mp4;codecs=avc1.42E01E",
      "video/mp4;codecs=h264",
      "video/mp4",
      "video/webm;codecs=vp8",
      "video/webm"
    ].find((m) => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } }) || "";
    const mr = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1800000 }) : new MediaRecorder(stream);
    mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) pixhRecState.chunks.push(e.data); };
    mr.onstop = async () => {
      const durMs = Math.max(1000, Date.now() - pixhRecState.startMs);
      const finalMime = (mr.mimeType || mime || "video/mp4").split(";")[0];
      let blob = new Blob(pixhRecState.chunks, { type: finalMime });
      if (finalMime.includes("mp4")) {
        try {
          const buf = await blob.arrayBuffer();
          blob = new Blob([pixhPatchMp4Duration(buf, durMs)], { type: finalMime });
        } catch {}
      }
      pixhFinalizeClipBlob(game, blob, durMs);
    };
    pixhRecState.recorder = mr;
    mr.start();
  } catch {
    pixhRecState.active = false;
    pixhRecState.mode = null;
    updatePixhRecHudUI();
    showToast?.("Could not start video encoder on this device.");
  }
}

async function pixhRecStart(game) {
  if (pixhRecState.active || !game) return;
  pixhBindRecBridgeListener();
  pixhRecState.pendingClip = null;

  // 1) Same-origin fast path (web store on same domain)
  const sourceCanvas = findGameSourceCanvas();
  if (sourceCanvas) {
    await pixhRecStartDirect(game, sourceCanvas, null, null);
    return;
  }

  // 2) Cross-origin Android APK bridge path (postMessage to pixh-rec-bridge.js inside game iframe)
  const frame = el("game-frame");
  if (frame?.contentWindow) {
    if (pixhRecState.startTimeout) clearTimeout(pixhRecState.startTimeout);
    try {
      frame.contentWindow.postMessage({
        type: "PIXH_REC_START",
        game: {
          id: game.id,
          title: game.title,
          category: game.category || "",
          tags: Array.isArray(game.tags) ? game.tags : [],
          theme: game.theme || "",
          orientation: game.orientation || "auto"
        },
        borderStyle: pixhGetBorderStylePref(),
        playerName: localStorage.getItem("pixh_player_name") || "PIXH_Player"
      }, "*");
    } catch {}

    pixhRecState.startTimeout = setTimeout(async () => {
      pixhRecState.startTimeout = null;
      if (pixhRecState.active) return;
      // 3) Desktop browser fallback if game hasn't added pixh-rec-bridge.js yet
      if (navigator.mediaDevices?.getDisplayMedia) {
        try {
          const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
          const displayVideo = document.createElement("video");
          displayVideo.srcObject = displayStream;
          displayVideo.muted = true;
          displayVideo.playsInline = true;
          await displayVideo.play();
          await pixhRecStartDirect(game, null, displayStream, displayVideo);
          return;
        } catch {}
      }
      showToast?.("Add pixh-rec-bridge.js to this game to enable in-app recording.");
    }, 2600);
    return;
  }

  showToast?.("Wait for the game to load, then tap REC again.");
}

function pixhRecStopInternal(returnPromise) {
  if (pixhRecState.startTimeout) {
    clearTimeout(pixhRecState.startTimeout);
    pixhRecState.startTimeout = null;
  }
  if (!pixhRecState.active) {
    if (returnPromise) {
      const clip = pixhRecState.pendingClip;
      pixhRecState.pendingClip = null;
      return Promise.resolve(clip || null);
    }
    return null;
  }

  // Bridge mode stop (iframe finalizes and transfers ArrayBuffer via PIXH_REC_RESULT)
  if (pixhRecState.mode === "bridge") {
    const frame = el("game-frame");
    const sendStop = () => {
      try { frame?.contentWindow?.postMessage({ type: "PIXH_REC_STOP" }, "*"); } catch {}
    };
    if (returnPromise) {
      return new Promise((resolve) => {
        pixhRecState.stopPromiseResolve = resolve;
        sendStop();
        setTimeout(() => {
          if (pixhRecState.stopPromiseResolve) {
            const fn = pixhRecState.stopPromiseResolve;
            pixhRecState.stopPromiseResolve = null;
            pixhRecState.active = false;
            pixhRecState.mode = null;
            updatePixhRecHudUI();
            fn(null);
          }
        }, 3500);
      });
    }
    sendStop();
    return null;
  }

  // Direct mode stop
  pixhRecState.active = false;
  pixhRecState.mode = null;
  if (pixhRecState.rafId) cancelAnimationFrame(pixhRecState.rafId);
  pixhRecState.rafId = null;
  if (pixhRecState.displayStream) {
    try { pixhRecState.displayStream.getTracks().forEach((t) => t.stop()); } catch {}
    pixhRecState.displayStream = null;
  }
  if (pixhRecState.displayVideo) {
    try { pixhRecState.displayVideo.pause(); pixhRecState.displayVideo.srcObject = null; } catch {}
    pixhRecState.displayVideo = null;
  }
  updatePixhRecHudUI();
  const mr = pixhRecState.recorder;
  if (!mr || mr.state === "inactive") return returnPromise ? Promise.resolve(null) : null;
  if (returnPromise) {
    return new Promise((resolve) => {
      pixhRecState.stopPromiseResolve = resolve;
      mr.stop();
      setTimeout(() => {
        if (pixhRecState.stopPromiseResolve) {
          const fn = pixhRecState.stopPromiseResolve;
          pixhRecState.stopPromiseResolve = null;
          fn(null);
        }
      }, 2500);
    });
  }
  mr.stop();
  return null;
}

function pixhRecOnGameOpen(game) {
  pixhBindRecBridgeListener();
  if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
  pixhRecState.game = game;
  pixhRecState.active = false;
  pixhRecState.mode = null;
  pixhRecState.bridgeReady = false;
  pixhRecState.pendingClip = null;
  pixhRecState.pendingAutoStart = Boolean(window.__pixhAutoRecordNextRun);
  window.__pixhAutoRecordNextRun = false;
  ensurePixhPlayerRecHud();
  updatePixhRecHudUI();

  const frame = el("game-frame");
  if (frame) {
    frame.onload = () => {
      if (window.__pixhActiveGameId !== game.id) return;
      try { frame.contentWindow?.postMessage({ type: "PIXH_REC_PING" }, "*"); } catch {}
      if (pixhRecState.pendingAutoStart) {
        setTimeout(() => {
          if (pixhRecState.pendingAutoStart && window.__pixhActiveGameId === game.id && !pixhRecState.active) {
            pixhRecState.pendingAutoStart = false;
            pixhRecStart(game);
          }
        }, 700);
      }
    };
  }
}

async function pixhRecOnGameClose() {
  pixhRecState.pendingAutoStart = false;
  if (pixhRecState.startTimeout) { clearTimeout(pixhRecState.startTimeout); pixhRecState.startTimeout = null; }
  if (pixhRecState.active) return await pixhRecStopInternal(true);
  if (pixhRecState.pendingClip) {
    const clip = pixhRecState.pendingClip;
    pixhRecState.pendingClip = null;
    return clip;
  }
  return null;
}

async function pixhBlobToBase64(blob) {
  return await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result || "").split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function pixhRecSaveClipToDevice(clipInfo, opts) {
  const ext = clipInfo.ext || (String(clipInfo.mimeType || clipInfo.blob?.type || "").includes("mp4") ? "mp4" : "webm");
  const filename = `PIXH_${String(clipInfo.gameId || "clip").replace(/[^a-z0-9_-]/gi, "")}_${Date.now()}.${ext}`;
  const silent = !!opts?.silent;
  try {
    const FS = window.Capacitor?.Plugins?.Filesystem;
    if (FS?.writeFile) {
      const b64 = await pixhBlobToBase64(clipInfo.blob);
      // 1) Try Movies/PIXH_Clips in EXTERNAL_STORAGE so Android Gallery indexes it directly
      try {
        const res = await FS.writeFile({
          path: `Movies/PIXH_Clips/${filename}`,
          data: b64,
          directory: "EXTERNAL_STORAGE",
          recursive: true
        });
        clipInfo.nativeUri = res.uri;
        if (!silent) showToast?.(`Saved to Movies/PIXH_Clips (${ext.toUpperCase()})!`);
        return res.uri;
      } catch {}
      // 2) Scoped-storage safe fallback: Documents/PIXH_Clips
      const res = await FS.writeFile({
        path: `PIXH_Clips/${filename}`,
        data: b64,
        directory: "DOCUMENTS",
        recursive: true
      });
      clipInfo.nativeUri = res.uri;
      if (!silent) showToast?.(`Saved to Documents/PIXH_Clips (${ext.toUpperCase()})!`);
      return res.uri;
    }
  } catch {}
  const a = document.createElement("a");
  a.href = clipInfo.url;
  a.download = filename;
  a.click();
  if (!silent) showToast?.(`Clip downloaded (.${ext})!`);
  return null;
}

async function pixhRecShareClipNative(clipInfo) {
  const ext = clipInfo.ext || (String(clipInfo.mimeType || clipInfo.blob?.type || "").includes("mp4") ? "mp4" : "webm");
  const mime = clipInfo.mimeType || (ext === "mp4" ? "video/mp4" : "video/webm");
  const filename = `PIXH_${String(clipInfo.gameId || "clip").replace(/[^a-z0-9_-]/gi, "")}.${ext}`;
  try {
    const Share = window.Capacitor?.Plugins?.Share;
    const FS = window.Capacitor?.Plugins?.Filesystem;
    if (Share?.share && FS?.writeFile) {
      // Write to CACHE so Capacitor FileProvider can always attach the video to WhatsApp/Instagram/Gallery
      let shareUri = clipInfo.cacheUri;
      if (!shareUri) {
        const b64 = await pixhBlobToBase64(clipInfo.blob);
        const res = await FS.writeFile({
          path: `PIXH_Share/${filename}`,
          data: b64,
          directory: "CACHE",
          recursive: true
        });
        shareUri = res.uri;
        clipInfo.cacheUri = shareUri;
      }
      await Share.share({
        title: `${clipInfo.title} · PIXH Highlight`,
        text: `Check out my gameplay clip from ${clipInfo.title} on PIXH Games Store! 🎮🔥`,
        files: [shareUri],
        dialogTitle: "Share PIXH Highlight"
      });
      return;
    }
    if (navigator.share) {
      const file = new File([clipInfo.blob], filename, { type: mime });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: clipInfo.title, files: [file] });
        return;
      }
    }
  } catch {}
  await pixhRecSaveClipToDevice(clipInfo);
}

function pixhRecPostClipToMoments(clipInfo) {
  try {
    const key = `pixh_moments_${clipInfo.gameId}`;
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    const playerName = localStorage.getItem("pixh_player_name") || "PIXH Player";
    list.unshift({
      id: `clip_${Date.now()}`,
      type: "video",
      src: clipInfo.url,
      poster: clipInfo.poster || "",
      author: `@${playerName}`,
      caption: `Recorded in ${clipInfo.title} with PIXH Gaming Border 🎬`,
      likes: 1,
      liked: true,
      at: Date.now()
    });
    localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));
    showToast?.("Posted to Best Moments!");
  } catch {}
}
