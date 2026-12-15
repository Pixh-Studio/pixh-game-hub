const LIBRARY_URL = "https://pixh-game-hub.pixhstudio.workers.dev"; // set in Step 3
const $ = (id) => document.getElementById(id);
const P = window.Capacitor?.Plugins || {};
const colors = ["#ff4fa3", "#3de3ff", "#c6ff3d", "#ffb13d"];

async function loadGames() {
  let data, offline = false;
  try {
    const r = await fetch(`${LIBRARY_URL}/games.json?t=${Date.now()}`);
    data = await r.json();
    localStorage.setItem("games", JSON.stringify(data));
  } catch {
    offline = true;
    try { data = JSON.parse(localStorage.getItem("games")); } catch {}
  }
  if (!data) { $("msg").textContent = "No connection. Connect to the internet once to load your games."; return; }
  if (offline) $("msg").textContent = "You're offline. Games may not load until you reconnect.";
  if (data.latestBuild > window.APP_BUILD && data.apkUrl) {
    $("update").href = data.apkUrl; $("update").classList.remove("hidden");
  }
  $("grid").innerHTML = "";
  data.games.forEach((g, i) => {
    const c = document.createElement("div");
    const soon = g.status === "soon";
    c.className = "card" + (soon ? " soon" : "");
    c.style.setProperty("--c", colors[i % colors.length]);
    c.innerHTML = (g.cover ? `<img src="${LIBRARY_URL}/${g.cover}" alt="">` : "") +
      `<span class="em">${g.emoji || "🎮"}</span>` +
      (g.new && !soon ? `<span class="badge">NEW</span>` : "") +
      `<h3></h3><p></p>`;
    c.querySelector("h3").textContent = g.title;
    c.querySelector("p").textContent = soon ? "Coming soon" : g.desc;
    if (!soon) c.onclick = () => openGame(g);
    $("grid").appendChild(c);
  });
}

async function openGame(g) {
  $("spin").classList.remove("hidden");
  $("frame").onload = () => $("spin").classList.add("hidden");
  $("frame").src = `${LIBRARY_URL}/${g.path}`;
  $("player").classList.remove("hidden");
  try {
    await P.StatusBar?.hide();
    if (g.orientation === "portrait" || g.orientation === "landscape") await P.ScreenOrientation?.lock({ orientation: g.orientation });
    else await P.ScreenOrientation?.unlock();
  } catch {}
}

async function closeGame() {
  $("player").classList.add("hidden");
  $("frame").src = "about:blank";
  try { await P.StatusBar?.show(); await P.ScreenOrientation?.lock({ orientation: "portrait" }); } catch {}
}

$("exit").onclick = closeGame;
P.App?.addListener("backButton", () => {
  if (!$("player").classList.contains("hidden")) closeGame(); else P.App.exitApp();
});
loadGames();
