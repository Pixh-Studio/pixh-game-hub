(() => {
  const el = (id) => document.getElementById(id);
  const toBase64 = (str) => btoa(unescape(encodeURIComponent(str)));
  let taps = 0;
  let tapTimer = null;
  let draft = null;
  let currentIdx = 0;

  el("version-tap").addEventListener("click", () => {
    taps++;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => (taps = 0), 1500);
    if (taps >= 7) {
      taps = 0;
      el("settings-modal").classList.add("hidden");
      openAdmin();
    }
  });

  function openAdmin() {
    el("admin-modal").classList.remove("hidden");
    const token = localStorage.getItem("pixh_gh_token");
    el("admin-auth").classList.toggle("hidden", !!token);
    el("admin-editor").classList.toggle("hidden", !token);
    if (token) loadDraft();
  }

  function loadDraft() {
    draft = JSON.parse(JSON.stringify(window.PIXH_DATA || { latestBuild: 4, store: { banner: {} }, games: [] }));
    draft.store = draft.store || { name: "PIXH GAME STORE", theme: "pixh-dark", banner: {} };
    draft.store.banner = draft.store.banner || {};

    el("adm-theme").value = draft.store.theme || "pixh-dark";
    el("adm-latest-build").value = draft.latestBuild || window.PIXH_CONFIG.APP_BUILD;
    el("adm-banner-badge").value = draft.store.banner.badge || "";
    el("adm-banner-title").value = draft.store.banner.title || "";
    el("adm-banner-sub").value = draft.store.banner.subtitle || "";
    el("adm-banner-img").value = draft.store.banner.imageUrl || "";

    const bSel = el("adm-banner-game");
    const gSel = el("adm-game-select");
    bSel.innerHTML = "";
    gSel.innerHTML = "";
    draft.games.forEach((g, idx) => {
      bSel.add(new Option(g.title, g.id));
      gSel.add(new Option(g.title, idx));
    });
    bSel.value = draft.store.banner.gameId || draft.games[0]?.id || "";
    currentIdx = 0;
    fillGameForm(0);
  }

  function fillGameForm(idx) {
    const g = draft.games[idx];
    if (!g) return;
    el("adm-g-title").value = g.title || "";
    el("adm-g-desc").value = g.desc || "";
    el("adm-g-banner").value = g.banner || "";
    el("adm-g-icon").value = g.icon || g.emoji || "";
    el("adm-g-tags").value = (g.tags || []).join(", ");
    el("adm-g-status").value = g.status || "live";
    el("adm-g-orient").value = g.orientation || "auto";
    el("adm-g-new").checked = !!g.new;
  }

  function syncCurrentGame() {
    const g = draft.games[currentIdx];
    if (!g) return;
    g.title = el("adm-g-title").value.trim();
    g.desc = el("adm-g-desc").value.trim();
    g.banner = el("adm-g-banner").value.trim();
    g.icon = el("adm-g-icon").value.trim();
    g.tags = el("adm-g-tags").value.split(",").map((t) => t.trim()).filter(Boolean);
    g.status = el("adm-g-status").value;
    g.orientation = el("adm-g-orient").value;
    g.new = el("adm-g-new").checked;
  }

  el("adm-game-select").onchange = (e) => {
    syncCurrentGame();
    currentIdx = Number(e.target.value || 0);
    fillGameForm(currentIdx);
  };

  el("close-admin").onclick = () => el("admin-modal").classList.add("hidden");

  el("save-token-btn").onclick = () => {
    const token = el("gh-token-input").value.trim();
    if (!token) return;
    localStorage.setItem("pixh_gh_token", token);
    el("gh-token-input").value = "";
    openAdmin();
  };

  el("admin-logout").onclick = () => {
    localStorage.removeItem("pixh_gh_token");
    openAdmin();
  };

  el("admin-refresh").onclick = async () => {
    el("admin-status").textContent = "Refreshing catalog...";
    await window.reloadPixhStore(true);
    loadDraft();
    el("admin-status").textContent = "Catalog refreshed from server.";
  };

  el("admin-publish").onclick = async () => {
    syncCurrentGame();
    draft.latestBuild = Number(el("adm-latest-build").value) || window.PIXH_CONFIG.APP_BUILD;
    draft.store.theme = el("adm-theme").value;
    draft.store.banner = {
      badge: el("adm-banner-badge").value.trim(),
      title: el("adm-banner-title").value.trim(),
      subtitle: el("adm-banner-sub").value.trim(),
      imageUrl: el("adm-banner-img").value.trim(),
      gameId: el("adm-banner-game").value
    };

    const status = el("admin-status");
    const token = localStorage.getItem("pixh_gh_token");
    const { GH_OWNER, GH_REPO, GH_FILE } = window.PIXH_CONFIG;
    const apiUrl = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/contents/${GH_FILE}`;
    const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };

    status.textContent = "Publishing live...";
    try {
      const getRes = await fetch(apiUrl, { headers });
      if (!getRes.ok) throw new Error("Check your GitHub token permissions.");
      const { sha } = await getRes.json();

      const putRes = await fetch(apiUrl, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "Admin update store catalog",
          content: toBase64(JSON.stringify(draft, null, 2)),
          sha
        })
      });
      if (!putRes.ok) throw new Error("Publish failed.");

      window.applyPixhCatalog(draft);
      status.textContent = "Published! Updated here now and live for everyone in ~25 seconds.";
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
    }
  };
})();
