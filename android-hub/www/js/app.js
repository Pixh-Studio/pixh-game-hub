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
  if (myRankEl) myRankEl.textContent = myIdx >= 0 ? `#${myIdx + 1}` : "#—";
  if (myScoreEl) myScoreEl.textContent = me ? Number(me.score || 0).toLocaleString() : "0";
}

async function submitGameScore(gameId, rawScore) {
  const score = Math.floor(Number(rawScore));
  if (!gameId || !Number.isFinite(score) || score <= 0) return;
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
    if (data?.ok && lbActiveGameId === gameId && el("leaderboard-modal") && !el("leaderboard-modal").classList.contains("hidden")) {
      renderLeaderboard(Array.isArray(data.entries) ? data.entries : []);
    }
  } catch {}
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
