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

    card.innerHTML = `
      <div class="card-poster">
        ${posterHtml}
        ${badgeHtml}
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
      if (!isLive) return;
      vibrate(14);
      openGame(game);
    };
    grid.appendChild(card);
  });
}

async function openGame(game) {
  window.__pixhActiveGameId = game.id;
  trackGamePlay(game.id);
  showGameSplash(3500);
  const v = storeData?.updatedAt || Date.now();
  const sep = String(game.path).includes("?") ? "&" : "?";
  el("game-frame").src = `${window.PIXH_CONFIG.LIBRARY_URL}/${game.path}${sep}v=${encodeURIComponent(v)}`;
  el("player").classList.remove("hidden");
  resetEdgeExit();
  try {
    await Plugins.StatusBar?.hide();
    if (game.orientation && game.orientation !== "auto") {
      await Plugins.ScreenOrientation?.lock({ orientation: game.orientation });
    }
  } catch {}
}

async function closeGame() {
  window.__pixhActiveGameId = "";
  hideGameSplashImmediate();
  el("player").classList.add("hidden");
  el("game-frame").src = "about:blank";
  el("back-toast").classList.add("hidden");
  hideGameOverShareToast();
  resetEdgeExit();
  try {
    await Plugins.StatusBar?.hide();
    await Plugins.ScreenOrientation?.unlock();
  } catch {}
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

  if (myNameEl) myNameEl.textContent = myName;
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
  if (isNewBest) localStorage.setItem(pbKey, String(score));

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
  el("leaderboard-modal")?.classList.remove("hidden");
  renderLbTabs();
  if (lbActiveGameId) loadLeaderboard(lbActiveGameId);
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

function loadCorsSafeImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const finish = (img) => resolve(img);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => finish(img);
    img.onerror = async () => {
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
  const autoCharCandidates = [explicitChar];
  if (matchText.includes("penguin")) {
    autoCharCandidates.push(
      resolveMediaUrl("assets/characters/penguin_character.png"),
      "assets/characters/penguin_character.png"
    );
  }
  if (matchText.includes("aura")) {
    autoCharCandidates.push(
      resolveMediaUrl("assets/characters/aura_character.png"),
      "assets/characters/aura_character.png"
    );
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
    cardFitText(c, tag, 114, 548, 450, 54, 30, 900, "left");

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
    cardFitText(c, tag, 272, 814, 390, 48, 26, 900, "left");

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
    cardFitText(c, tag, 328, 1254, 610, 54, 30, 900, "left");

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
  modal.querySelector("#pixh-share-save").onclick = () => {
    const cv = modal.querySelector("#pixh-share-canvas");
    const a = document.createElement("a");
    a.download = `pixh-${shareCardState.gameId || "rank"}-${shareCardState.style}.png`;
    a.href = cv.toDataURL("image/png");
    a.click();
  };
  modal.querySelector("#pixh-share-native").onclick = async () => {
    const cv = modal.querySelector("#pixh-share-canvas");
    const game = (storeData?.games || []).find((g) => g.id === shareCardState.gameId);
    const shareText = `I scored ${Number(shareCardState.score || 0).toLocaleString()} in ${game?.title || "PIXH Games"}! Can you beat me?`;
    try {
      const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
      const file = new File([blob], `pixh-rank-${shareCardState.style}.png`, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: "PIXH Games Rank Card", text: shareText, files: [file] });
        return;
      }
    } catch {}
    // Clean fallback: download PNG if native file share isn't supported
    const a = document.createElement("a");
    a.download = `pixh-${shareCardState.gameId || "rank"}-${shareCardState.style}.png`;
    a.href = cv.toDataURL("image/png");
    a.click();
  };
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
    if (stamp === lastStamp) return;
    lastStamp = stamp;
    clockEl.innerHTML = `${renderPixhClockSvg(`${h12}:${mins}`)}<span class="pixh-mini-clock-meridiem">${mer}</span>`;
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
