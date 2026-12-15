window.PIXH_CONFIG = {
  LIBRARY_URL: "https://pixh-game-hub.pixhstudio.workers.dev",
  APP_BUILD: 2,
  GH_OWNER: "Pixh-Studio",
  GH_REPO: "pixh-game-hub",
  GH_FILE: "web-library/games.json"
};

const Plugins = window.Capacitor?.Plugins || {};
let storeData = null;
let activeTag = "All";
let searchQuery = "";

const el = (id) => document.getElementById(id);
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&", "<": "<", ">": ">", '"': """, "'": "'" }[c]));

function vibrate(ms = 12) {
  if (localStorage.getItem("pixh_haptics") !== "off" && navigator.vibrate) navigator.vibrate(ms);
}

function applyTheme(storeTheme) {
  const override = localStorage.getItem("pixh_theme") || "store";
  const finalTheme = override === "store" ? (storeTheme || "pixh-dark") : override;
  document.documentElement.dataset.theme = finalTheme;
  el("theme-override").value = override;
}

async function loadCatalog(force = false) {
  try {
    const res = await fetch(`${window.PIXH_CONFIG.LIBRARY_URL}/games.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("Fetch failed");
    storeData = await res.json();
    localStorage.setItem("pixh_cached_catalog", JSON.stringify(storeData));
  } catch {
    storeData = JSON.parse(localStorage.getItem("pixh_cached_catalog") || "null");
  }

  if (!storeData) {
    el("empty-state").textContent = "Connect to the internet once to load PIXH GAME STORE.";
    el("empty-state").classList.remove("hidden");
    return;
  }

  window.PIXH_DATA = storeData;
  el("store-title").textContent = storeData.store?.name || "PIXH GAME STORE";
  applyTheme(storeData.store?.theme);
  renderUpdateBanner();
  renderHero();
  renderFilters();
  renderGames();
  if (force) vibrate(20);
}

function renderUpdateBanner() {
  const hasUpdate = Number(storeData.latestBuild || 1) > window.PIXH_CONFIG.APP_BUILD;
  el("update-bar").classList.toggle("hidden", !hasUpdate);
  if (hasUpdate) el("update-link").href = storeData.apkUrl;
}

function renderHero() {
  const b = storeData.store?.banner;
  if (!b || !b.title) return el("hero-banner").classList.add("hidden");
  el("hero-banner").classList.remove("hidden");
  el("hero-badge").textContent = b.badge || "FEATURED";
  el("hero-title").textContent = b.title;
  el("hero-sub").textContent = b.subtitle || "";
  el("hero-banner").style.backgroundImage = b.imageUrl
    ? `linear-gradient(rgba(8,10,18,0.55), rgba(8,10,18,0.85)), url('${b.imageUrl}')`
    : "";
  el("hero-play").onclick = () => {
    const target = (storeData.games || []).find((g) => g.id === b.gameId);
    if (target && target.status === "live") openGame(target);
  };
}

function renderFilters() {
  const tagSet = new Set(["All"]);
  (storeData.games || []).forEach((g) => (g.tags || []).forEach((t) => tagSet.add(t)));
  const bar = el("filter-bar");
  bar.innerHTML = "";
  tagSet.forEach((tag) => {
    const btn = document.createElement("button");
    btn.className = `chip${tag === activeTag ? " active" : ""}`;
    btn.textContent = tag;
    btn.onclick = () => {
      vibrate(8);
      activeTag = tag;
      el("grid-heading").textContent = tag === "All" ? "All Games" : `${tag} Games`;
      renderFilters();
      renderGames();
    };
    bar.appendChild(btn);
  });
}

function renderGames() {
  const q = searchQuery.trim().toLowerCase();
  const list = (storeData.games || []).filter((g) => {
    const matchTag = activeTag === "All" || (g.tags || []).includes(activeTag);
    const matchSearch = !q || g.title.toLowerCase().includes(q) || (g.desc || "").toLowerCase().includes(q) || (g.tags || []).join(" ").toLowerCase().includes(q);
    return matchTag && matchSearch;
  });

  const grid = el("game-grid");
  grid.innerHTML = "";
  el("game-count").textContent = `${list.length} ${list.length === 1 ? "game" : "games"}`;
  el("empty-state").classList.toggle("hidden", list.length > 0);

  list.forEach((game) => {
    const card = document.createElement("article");
    card.className = `card${game.status !== "live" ? " soon" : ""}`;
    const iconVal = game.icon || game.emoji || "🎮";
    const isUrl = /^https?:\/\/|^games\//.test(iconVal);
    const iconHtml = isUrl ? `<img src="${esc(iconVal)}" alt="" />` : esc(iconVal);
    const tagsHtml = (game.tags || []).slice(0, 2).map((t) => `<span class="tag">${esc(t)}</span>`).join("");

    card.innerHTML = `
      ${game.new && game.status === "live" ? '<span class="badge-new">NEW</span>' : ""}
      <div class="game-icon">${iconHtml}</div>
      <h4>${esc(game.title)}</h4>
      <p>${esc(game.desc || "")}</p>
      <div class="tags">${tagsHtml}</div>
    `;
    card.onclick = () => {
      vibrate(14);
      if (game.status === "live" && game.path) openGame(game);
    };
    grid.appendChild(card);
  });
}

async function openGame(game) {
  el("game-frame").src = `${window.PIXH_CONFIG.LIBRARY_URL}/${game.path}`;
  el("player").classList.remove("hidden");
  try {
    await Plugins.StatusBar?.hide();
    if (game.orientation && game.orientation !== "auto") {
      await Plugins.ScreenOrientation?.lock({ orientation: game.orientation });
    }
  } catch {}
}

async function closeGame() {
  el("player").classList.add("hidden");
  el("game-frame").src = "about:blank";
  try {
    await Plugins.StatusBar?.show();
    await Plugins.ScreenOrientation?.lock({ orientation: "portrait" });
  } catch {}
}

// UI Events
el("exit-btn").onclick = closeGame;
el("search-toggle").onclick = () => {
  el("search-bar").classList.toggle("hidden");
  if (!el("search-bar").classList.contains("hidden")) el("search-input").focus();
};
el("search-input").oninput = (e) => { searchQuery = e.target.value; renderGames(); };
el("settings-btn").onclick = () => el("settings-modal").classList.remove("hidden");
el("close-settings").onclick = () => el("settings-modal").classList.add("hidden");
el("theme-override").onchange = (e) => {
  localStorage.setItem("pixh_theme", e.target.value);
  applyTheme(storeData?.store?.theme);
};
el("haptics-toggle").checked = localStorage.getItem("pixh_haptics") !== "off";
el("haptics-toggle").onchange = (e) => localStorage.setItem("pixh_haptics", e.target.checked ? "on" : "off");
el("refresh-catalog").onclick = () => { loadCatalog(true); el("settings-modal").classList.add("hidden"); };
el("check-update").onclick = async () => {
  await loadCatalog(true);
  if (Number(storeData?.latestBuild || 1) > window.PIXH_CONFIG.APP_BUILD) {
    window.open(storeData.apkUrl, "_blank");
  } else {
    alert("You are on the latest version of PIXH GAME STORE.");
  }
};

Plugins.App?.addListener("backButton", () => {
  if (!el("player").classList.contains("hidden")) closeGame();
  else if (!el("admin-modal").classList.contains("hidden")) el("admin-modal").classList.add("hidden");
  else if (!el("settings-modal").classList.contains("hidden")) el("settings-modal").classList.add("hidden");
  else Plugins.App.exitApp();
});

window.reloadPixhStore = loadCatalog;
loadCatalog();
