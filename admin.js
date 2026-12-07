const app = document.querySelector("#admin-app");
const noticeRegion = document.querySelector("#notice-region");
const state = { csrf: "", query: "", category: "", status: "all", page: 1, total: 0, pages: 1, items: [], categories: [], summary: {}, analytics: {}, pendingSearch: 0, dialogReturnFocus: null };

document.addEventListener("click", onClick);
document.addEventListener("submit", onSubmit);
document.addEventListener("input", onInput);
document.addEventListener("change", onChange);
document.addEventListener("keydown", onAdminKeydown);
document.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains("admin-product-image") || image.dataset.fallbackApplied) return;
  image.dataset.fallbackApplied = "true";
  image.src = "/assets/brand/image-fallback.svg";
}, true);
boot();

async function boot() {
  try {
    const categoryResponse = await fetch("/data/categories.json");
    if (categoryResponse.ok) state.categories = await categoryResponse.json();
    const session = await api("/api/admin/session");
    if (session.authenticated) {
      state.csrf = session.csrf;
      await renderDashboard();
    } else renderLogin();
  } catch {
    app.innerHTML = `<section class="login-shell"><div class="login-card"><img src="/assets/brand/beicustil-original.svg?v=2026-12-brand-palette-1" alt="BeiCuStil"><p class="eyebrow">Administrare locală</p><h1>Serverul nu răspunde.</h1><p class="subtle">Pornește serverul cu <code>python server.py</code>, apoi reîncarcă pagina.</p></div></section>`;
  }
}

function renderLogin(error = "") {
  app.innerHTML = `<section class="login-shell"><form class="login-card" id="login-form"><img src="/assets/brand/beicustil-original.svg?v=2026-12-brand-palette-1" alt="BeiCuStil"><p class="eyebrow">Spațiu de administrare</p><h1>Bun venit înapoi.</h1><p class="subtle">Gestionează catalogul local BeiCuStil. Introdu parola afișată în terminal la pornirea serverului. Parola rămâne salvată local în data/admin-password.txt.</p><div class="field"><label for="admin-password">Parolă de administrator</label><input id="admin-password" name="password" type="password" autocomplete="current-password" required autofocus></div>${error ? `<p class="subtle" role="alert">${escapeHTML(error)}</p>` : ""}<button class="button" type="submit">Intră în administrare</button><p class="login-help">Acces disponibil numai pe acest calculator. Modificările sunt păstrate local în SQLite și nu schimbă exportul original al catalogului.</p></form></section>`;
  document.querySelector("#admin-password")?.focus();
}

async function renderDashboard() {
  const filters = new URLSearchParams({ q: state.query, category: state.category, status: state.status, page: String(state.page) });
  const [result, summary, analytics] = await Promise.all([
    api(`/api/admin/products?${filters}`),
    api("/api/admin/summary"),
    api("/api/admin/analytics?days=30"),
  ]);
  state.items = result.items;
  state.total = result.total;
  state.pages = result.pages;
  state.summary = summary;
  state.analytics = analytics;
  const cards = [
    ["Produse \u00een catalog", summary.total, `${summary.active} active \u00b7 ${summary.archived} arhivate`, "all"],
    ["Disponibile", summary.available, "\u00een stoc și disponibile pentru cumpărare", "available"],
    ["Indisponibile", summary.outOfStock, "Produse active fără disponibilitate", "out-of-stock"],
    ["La ofertă", summary.onSale, "Marcate cu preț promoțional", "on-sale"],
    ["De completat", summary.missingImages + summary.missingDescriptions, `${summary.missingImages} fără imagine · ${summary.missingDescriptions} fără descriere`, "incomplete"],
    ["Modificări locale", summary.localOverrides, `${summary.categories} categorii în export${summary.lastLocalChange ? ` · schimbat ${new Date(summary.lastLocalChange).toLocaleDateString("ro-RO")}` : " · fără modificări salvate"}`, "local"],
  ];
  const statsMarkup = cards.map(([label, count, note, status], index) => `<button class="stat stat-action${index === 0 ? " stat-featured" : ""}${state.status === status ? " is-selected" : ""}" type="button" data-action="filter-status" data-status="${status}" aria-pressed="${state.status === status}"><span>${label}</span><strong>${Number(count).toLocaleString("ro-RO")}</strong><small>${note}</small><span class="stat-hint">Vezi produsele ↗</span></button>`).join("");
  const analyticsTotals = analytics.totals || {};
  const analyticsCards = [
    ["Vizualizări de pagină", analyticsTotals.pageViews || 0, "Navigări în magazin"],
    ["Vizualizări produse", analyticsTotals.productViews || 0, "Deschideri de pagini de produs"],
    ["Adăugări în coș", analyticsTotals.cartAdds || 0, "Semnal agregat de interes"],
    ["Favorite", analyticsTotals.favoriteAdds || 0, "Produse salvate pentru mai târziu"],
    ["Începuturi checkout", analyticsTotals.checkoutStarts || 0, "Checkout demonstrativ deschis"],
  ];
  const analyticsMarkup = analyticsCards.map(([label, count, note]) => `<article class="analytics-stat"><span>${label}</span><strong>${Number(count).toLocaleString("ro-RO")}</strong><small>${note}</small></article>`).join("");
  const topPages = analytics.topPages || [];
  const topPagesMarkup = topPages.length ? topPages.map((page) => `<tr><td><code>${escapeHTML(page.path)}</code></td><td>${Number(page.pageViews).toLocaleString("ro-RO")}</td><td>${formatDuration(page.averageDurationSeconds)}</td><td>${Number(page.productViews).toLocaleString("ro-RO")}</td><td>${Number(page.cartAdds).toLocaleString("ro-RO")}</td></tr>`).join("") : `<tr><td class="empty" colspan="5">Nu există încă vizite măsurate. Datele apar pe măsură ce vizitatorii navighează în magazin.</td></tr>`;
  const categoryOptions = state.categories.map((category) => `<option value="${escapeHTML(category.id)}" ${state.category === String(category.id) ? "selected" : ""}>${escapeHTML(category.name)}</option>`).join("");
  app.innerHTML = `<div class="admin-shell">
    <header class="topbar"><div class="topbar-brand"><a href="/"><img src="/assets/brand/beicustil-original.svg?v=2026-12-brand-palette-1" alt="BeiCuStil \u00b7 Acas\u0103"></a><span class="topbar-label">Administrare local\u0103</span></div>
      <div class="topbar-actions"><button class="button secondary" type="button" data-action="settings">Personalizeaz\u0103 magazinul</button><a class="button secondary" href="/" target="_blank" rel="noopener">Vezi magazinul</a><button class="button secondary" type="button" data-action="logout">Ie\u0219ire</button></div>
    </header>
    <main class="admin-main"><div class="page-heading"><div><p class="eyebrow">Spa\u021biul t\u0103u de lucru</p><h1>Catalogul magazinului</h1><p>Statistici pentru întregul catalog și instrumente pentru produsele locale.</p></div><button class="button" type="button" data-action="create">+ Adaug\u0103 produs</button></div>
      <section class="stats" aria-label="Instrumente rapide pentru catalog">${statsMarkup}</section>
      <section class="analytics-panel panel" aria-labelledby="analytics-title"><div class="panel-head"><div><p class="eyebrow">Ultimele 30 de zile</p><h2 id="analytics-title">Trafic și interes</h2><p>Date anonime, agregate; nu se înregistrează identificatori individuali.</p></div></div>
        <div class="analytics-stats">${analyticsMarkup}<article class="analytics-stat"><span>Timp mediu pe pagină</span><strong>${formatDuration(analytics.averageDurationSeconds || 0)}</strong><small>calculat din sesiunile cu durată măsurată</small></article></div>
        <div class="table-wrap analytics-table-wrap"><table><thead><tr><th>Pagină</th><th>Vizualizări</th><th>Timp mediu</th><th>Vizualizări produs</th><th>Adăugări în coș</th></tr></thead><tbody>${topPagesMarkup}</tbody></table></div>
        <p class="analytics-note">Aceste evenimente descriu navigarea și intenția de cumpărare, nu utilizatori individuali. Vânzările reale nu sunt disponibile: checkout-ul și plățile sunt demonstrative, iar comenzile nu sunt înregistrate.</p>
      </section>
      <section class="panel product-panel"><div class="panel-head"><div><h2>Produse</h2><p>${state.query || state.category || state.status !== "all" ? `Afișez ${state.total.toLocaleString("ro-RO")} rezultate pentru filtrele selectate.` : "Caută, filtrează, editează sau elimină produse din magazin."}</p></div>
        <div class="toolbar"><label class="visually-hidden" for="product-search">Caută după nume, SKU sau slug</label><input id="product-search" type="search" value="${escapeHTML(state.query)}" placeholder="Nume, SKU sau slug"><label class="visually-hidden" for="product-category-filter">Filtrează după categorie</label><select id="product-category-filter"><option value="">Toate categoriile</option>${categoryOptions}</select><label class="visually-hidden" for="product-status-filter">Filtrează după stare</label><select id="product-status-filter"><option value="all" ${state.status === "all" ? "selected" : ""}>Toate stările</option><option value="active" ${state.status === "active" ? "selected" : ""}>Active</option><option value="archived" ${state.status === "archived" ? "selected" : ""}>Arhivate</option><option value="available" ${state.status === "available" ? "selected" : ""}>Disponibile</option><option value="out-of-stock" ${state.status === "out-of-stock" ? "selected" : ""}>Stoc epuizat</option><option value="on-sale" ${state.status === "on-sale" ? "selected" : ""}>La ofertă</option><option value="incomplete" ${state.status === "incomplete" ? "selected" : ""}>De completat</option><option value="local" ${state.status === "local" ? "selected" : ""}>Modificări locale</option></select><label class="button secondary" for="product-import" role="button">Import JSON</label><input class="visually-hidden" id="product-import" type="file" accept="application/json,.json"><a class="button secondary" href="/api/admin/export" download>Export JSON</a></div>
      </div><div class="table-wrap"><table><thead><tr><th>Produs</th><th>Categorie</th><th>Preț</th><th>Disponibilitate</th><th><span class="visually-hidden">Acțiuni</span></th></tr></thead><tbody>${result.items.map(productRow).join("") || `<tr><td class="empty" colspan="5">Nu am găsit produse. Încearcă alte filtre sau adaugă un produs.</td></tr>`}</tbody></table></div>
      <div class="pagination"><span>${state.total.toLocaleString("ro-RO")} produse \u00b7 pagina ${state.page} din ${state.pages}</span><div class="pagination-controls"><button class="button secondary" type="button" data-action="page" data-page="${Math.max(1,state.page-1)}" ${state.page <= 1 ? "disabled" : ""}>\u2190 \u00cenapoi</button><button class="button secondary" type="button" data-action="page" data-page="${Math.min(state.pages,state.page+1)}" ${state.page >= state.pages ? "disabled" : ""}>\u00cenainte \u2192</button></div></div></section>
      <p class="callout">Catalogul sursă rămâne nemodificat: editările se salvează local în SQLite. Eliminarea arhivează produsul astfel încât să poată fi restaurat.</p>
    </main></div>`;
}

async function openSettings() {
  try {
    const settings = await api("/api/admin/settings");
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop settings-backdrop";
    backdrop.dataset.action = "backdrop";
    backdrop.innerHTML = `<form class="editor settings-editor" id="site-settings-form" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <div class="editor-head"><div><p class="eyebrow">Configurare local\u0103</p><h2 id="settings-title">Personalizeaz\u0103 magazinul</h2><p>Previzualizarea public\u0103 folose\u0219te aceste set\u0103ri dup\u0103 re\u00eenc\u0103rcare.</p></div><button class="close-button" type="button" data-action="close-editor" aria-label="\u00cenchide">\u00d7</button></div>
      <div class="editor-grid">
        <div class="field wide"><label for="setting-announcement">Mesajul de sus *</label><input id="setting-announcement" name="announcement" maxlength="140" value="${escapeHTML(settings.announcement)}" required></div>
        <div class="field wide"><label for="setting-eyebrow">Etichet\u0103 \u00een hero *</label><input id="setting-eyebrow" name="heroEyebrow" maxlength="90" value="${escapeHTML(settings.heroEyebrow)}" required></div>
        <div class="field wide"><label for="setting-title">Titlu principal *</label><textarea id="setting-title" name="heroTitle" maxlength="100" rows="2" required>${escapeHTML(settings.heroTitle)}</textarea><small class="field-hint">Folose\u0219te o linie nou\u0103 pentru a separa titlul \u00een dou\u0103 r\u00e2nduri.</small></div>
        <div class="field wide"><label for="setting-copy">Descriere principal\u0103 *</label><textarea id="setting-copy" name="heroCopy" maxlength="300" required>${escapeHTML(settings.heroCopy)}</textarea></div>
        <div class="field"><label for="setting-wine">Culoare principal\u0103</label><input id="setting-wine" name="wine" type="color" value="${escapeHTML(settings.wine)}"></div>
        <div class="field"><label for="setting-gold">Culoare accent</label><input id="setting-gold" name="gold" type="color" value="${escapeHTML(settings.gold)}"></div>
        <div class="field"><label for="setting-shipping">Livrare gratuit\u0103 de la (lei)</label><input id="setting-shipping" name="freeShippingFromLei" type="number" min="0" max="100000" step="1" value="${Number(settings.freeShippingFromLei)}"></div>
      </div>
      <div class="settings-preview"><span class="settings-swatch" style="--preview-wine:${escapeHTML(settings.wine)};--preview-gold:${escapeHTML(settings.gold)}"></span><p>Paleta se aplic\u0103 butoanelor \u0219i accentelor. Set\u0103rile sunt salvate local.</p></div>
      <div class="editor-actions"><span></span><div class="editor-actions-right"><button class="button secondary" type="button" data-action="close-editor">Anuleaz\u0103</button><button class="button" type="submit">Salveaz\u0103 set\u0103rile</button></div></div>
    </form>`;
    openAdminDialog(backdrop, "#setting-announcement");
  } catch (error) { toast(error.message, true); }
}

function productRow(product) {
  const availability = product.archived ? "Arhivat" : product.inStock ? "În stoc" : "Stoc epuizat";
  const badge = product.archived ? "archived" : product.inStock ? "" : "out";
  const image = product.images?.[0]?.url || product.images?.[0]?.thumbnail || "/assets/brand/image-fallback.svg";
  const categories = (product.categories || []).map((category) => category.name).filter(Boolean);
  const categoryMarkup = categories.length
    ? `<div class="product-categories">${categories.slice(0, 3).map((category) => `<span>${escapeHTML(category)}</span>`).join("")}${categories.length > 3 ? `<small>+${categories.length - 3}</small>` : ""}</div>`
    : `<span class="product-meta">Fără categorie</span>`;
  return `<tr><td class="product-cell"><img class="admin-product-image" src="${escapeHTML(image)}" alt="" loading="lazy" decoding="async"><div class="product-cell-copy"><strong>${escapeHTML(product.name || "Produs fără nume")}</strong><span class="product-meta">SKU ${escapeHTML(product.sku || product.slug || "neatribuit")}</span></div></td><td class="category-cell">${categoryMarkup}</td><td class="price">${formatPrice(product.priceMinor)}</td><td class="availability-cell"><span class="badge ${badge}">${availability}</span></td><td><div class="actions"><button class="icon-button" type="button" data-action="edit" data-id="${escapeHTML(product.id)}" aria-label="Editează ${escapeHTML(product.name)}" title="Editează produsul">✎</button>${product.archived ? `<button class="icon-button" type="button" data-action="restore" data-id="${escapeHTML(product.id)}" aria-label="Restabilește ${escapeHTML(product.name)}" title="Restabilește produsul">↶</button>` : `<button class="icon-button remove-product-button" type="button" data-action="archive" data-id="${escapeHTML(product.id)}" aria-label="Elimină ${escapeHTML(product.name)} din magazin" title="Elimină din magazin">⌫</button>`}</div></td></tr>`;
}

function openEditor(product = null) {
  const isNew = !product;
  const image = product?.images?.[0]?.url || product?.images?.[0]?.thumbnail || "";
  const price = isNew ? "" : (Number(product.priceMinor || 0) / 100).toFixed(2);
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.dataset.action = "backdrop";
  const selectedCategories = new Set((product?.categories || []).map((category) => String(category.id || category.slug)));
  backdrop.innerHTML = `<form class="editor" id="product-editor" data-id="${escapeHTML(product?.id || "")}" role="dialog" aria-modal="true" aria-labelledby="product-editor-title"><div class="editor-head"><div><h2 id="product-editor-title">${isNew ? "Adaugă un produs" : "Editează produsul"}</h2><p>Prețul se introduce în lei. Datele sursă rămân neatinse.</p></div><button class="close-button" type="button" data-action="close-editor" aria-label="Închide">×</button></div><div class="editor-grid"><div class="field wide"><label for="edit-name">Nume produs *</label><input id="edit-name" name="name" maxlength="240" value="${escapeHTML(product?.name || "")}" required></div><div class="field"><label for="edit-price">Preț (lei) *</label><input id="edit-price" name="price" type="number" min="0" max="1000000" step="0.01" value="${price}" required></div><div class="field"><label for="edit-sku">SKU</label><input id="edit-sku" name="sku" value="${escapeHTML(product?.sku || "")}"></div><div class="field"><label for="edit-stock">Disponibilitate</label><select id="edit-stock" name="stock"><option value="in-stock" ${product?.inStock !== false ? "selected" : ""}>În stoc</option><option value="out-of-stock" ${product?.inStock === false ? "selected" : ""}>Stoc epuizat</option></select></div><div class="field"><label for="edit-image">Adresă imagine</label><input id="edit-image" name="image" type="url" placeholder="https://…" value="${escapeHTML(image)}"></div><div class="field wide"><label for="edit-categories">Categorii</label><select id="edit-categories" name="categories" multiple size="6">${state.categories.map((category) => `<option value="${escapeHTML(category.id)}" ${selectedCategories.has(String(category.id)) || selectedCategories.has(category.slug) ? "selected" : ""}>${escapeHTML(category.name)}</option>`).join("")}</select><small class="field-hint">Pe computer poți selecta mai multe cu Ctrl sau Command. Pe telefon, atinge categoriile dorite.</small></div><div class="field wide"><label for="edit-short">Descriere scurtă</label><textarea id="edit-short" name="shortDescription">${escapeHTML(product?.shortDescription || "")}</textarea></div></div><div class="editor-actions">${isNew ? "<span></span>" : `<button class="button danger" type="button" data-action="archive-from-editor" data-id="${escapeHTML(product.id)}">Elimină din magazin</button>`}<div class="editor-actions-right"><button class="button secondary" type="button" data-action="close-editor">Anulează</button><button class="button" type="submit">Salvează produsul</button></div></div></form>`;
  openAdminDialog(backdrop, "#edit-name");
}

function openAdminDialog(backdrop, focusSelector) {
  state.dialogReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.append(backdrop);
  backdrop.querySelector(focusSelector)?.focus();
}

function closeAdminDialog() {
  const backdrop = document.querySelector(".modal-backdrop");
  if (!backdrop) return;
  backdrop.remove();
  state.dialogReturnFocus?.focus?.();
  state.dialogReturnFocus = null;
}

function onAdminKeydown(event) {
  const dialog = document.querySelector(".modal-backdrop [role=dialog]");
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeAdminDialog();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...dialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((element) => element.getClientRects().length);
  if (!focusable.length) { event.preventDefault(); dialog.focus(); return; }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
}

async function onSubmit(event) {
  const form = event.target;
  if (form.id === "login-form") {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const session = await api("/api/admin/login", { method: "POST", body: { password: new FormData(form).get("password") } });
      state.csrf = session.csrf;
      await renderDashboard();
      toast("Ai intrat în administrare.");
    } catch (error) { renderLogin(error.message); }
    return;
  }
  if (form.id === "site-settings-form") {
    event.preventDefault();
    const data = new FormData(form);
    const payload = {
      announcement: String(data.get("announcement") || "").trim(),
      heroEyebrow: String(data.get("heroEyebrow") || "").trim(),
      heroTitle: String(data.get("heroTitle") || "").trim(),
      heroCopy: String(data.get("heroCopy") || "").trim(),
      wine: String(data.get("wine") || "#8f2639"),
      gold: String(data.get("gold") || "#c9a96e"),
      freeShippingFromLei: Number(data.get("freeShippingFromLei")),
    };
    try {
      await api("/api/admin/settings", { method: "PUT", body: payload, protected: true });
      closeAdminDialog();
      await renderDashboard();
      toast("Set\u0103rile magazinului au fost salvate.");
    } catch (error) { toast(error.message, true); }
    return;
  }
  if (form.id === "product-editor") {
    event.preventDefault();
    const data = new FormData(form);
    const productId = form.dataset.id;
    const imageUrl = String(data.get("image") || "").trim();
    const current = state.items.find((item) => String(item.id) === productId);
    const payload = {
      ...(current || {}),
      name: String(data.get("name")).trim(),
      slug: current?.slug || slugify(String(data.get("name"))),
      sku: String(data.get("sku") || "").trim(),
      priceMinor: Math.round(Number(data.get("price")) * 100),
      regularPriceMinor: Math.round(Number(data.get("price")) * 100),
      shortDescription: String(data.get("shortDescription") || "").trim(),
      categories: data.getAll("categories").map((id) => state.categories.find((category) => String(category.id) === String(id))).filter(Boolean).map(({ id, name, slug }) => ({ id: String(id), name, slug })),
      inStock: data.get("stock") === "in-stock",
      purchasable: data.get("stock") === "in-stock",
      stockStatus: data.get("stock"),
      images: imageUrl ? [{ url: imageUrl, thumbnail: imageUrl, alt: String(data.get("name")).trim() }] : (current?.images || []),
    };
    try {
      if (productId) await api(`/api/admin/products/${encodeURIComponent(productId)}`, { method: "PUT", body: payload });
      else await api("/api/admin/products", { method: "POST", body: payload });
      closeAdminDialog();
      await renderDashboard();
      toast("Produsul a fost salvat.");
    } catch (error) { toast(error.message, true); }
  }
}

async function onClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "create") openEditor();
  if (action === "settings") openSettings();
  if (action === "edit") openEditor(state.items.find((item) => String(item.id) === button.dataset.id));
  if (action === "filter-status") {
    state.status = button.dataset.status || "all";
    if (state.status === "all") {
      state.query = "";
      state.category = "";
    }
    state.page = 1;
    await renderDashboard();
  }
  if (action === "page") { state.page = Number(button.dataset.page); await renderDashboard(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  if (action === "close-editor" || (action === "backdrop" && event.target === button)) closeAdminDialog();
  if (action === "archive" || action === "archive-from-editor") {
    const product = state.items.find((item) => String(item.id) === button.dataset.id);
    if (!product || !window.confirm(`Elimini „${product.name}” din magazin? Produsul va fi arhivat și poate fi restaurat ulterior.`)) return;
    try { await api(`/api/admin/products/${encodeURIComponent(product.id)}`, { method: "DELETE" }); closeAdminDialog(); await renderDashboard(); toast("Produsul a fost arhivat."); }
    catch (error) { toast(error.message, true); }
  }
  if (action === "restore") {
    const product = state.items.find((item) => String(item.id) === button.dataset.id);
    if (!product) return;
    try { await api(`/api/admin/products/${encodeURIComponent(product.id)}`, { method: "PUT", body: { ...product, archived: false } }); await renderDashboard(); toast("Produsul este din nou vizibil în catalog."); }
    catch (error) { toast(error.message, true); }
  }
  if (action === "logout") {
    try { await api("/api/admin/logout", { method: "POST", body: {}, protected: true }); state.csrf = ""; renderLogin(); }
    catch (error) { toast(error.message, true); }
  }
}

function onInput(event) {
  if (event.target.id !== "product-search") return;
  const input = event.target;
  const caret = input.selectionStart;
  window.clearTimeout(state.pendingSearch);
  state.pendingSearch = window.setTimeout(async () => {
    state.query = input.value.trim();
    state.page = 1;
    await renderDashboard();
    const refreshedInput = document.querySelector("#product-search");
    refreshedInput?.focus();
    if (refreshedInput && caret !== null) refreshedInput.setSelectionRange(caret, caret);
  }, 260);
}

async function onChange(event) {
  if (event.target.id === "product-category-filter") {
    state.category = event.target.value;
    state.page = 1;
    await renderDashboard();
    return;
  }
  if (event.target.id === "product-status-filter") {
    state.status = event.target.value;
    state.page = 1;
    await renderDashboard();
    return;
  }
  if (event.target.id !== "product-import" || !event.target.files?.[0]) return;
  const file = event.target.files[0];
  try {
    const text = await file.text();
    const products = JSON.parse(text);
    if (!Array.isArray(products)) throw new Error("Fișierul trebuie să conțină o listă JSON de produse.");
    if (!window.confirm(`Importăm ${products.length.toLocaleString("ro-RO")} produse? Înregistrările cu același ID vor primi modificări.`)) return;
    const result = await api("/api/admin/import", { method: "POST", body: products, protected: true });
    state.query = ""; state.page = 1; await renderDashboard(); toast(`${result.saved.toLocaleString("ro-RO")} produse importate.`);
  } catch (error) { toast(error.message, true); }
  finally { event.target.value = ""; }
}

async function api(url, options = {}) {
  const headers = { "Accept": "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.protected || ["PUT", "DELETE"].includes(options.method)) headers["X-CSRF-Token"] = state.csrf;
  const response = await fetch(url, { method: options.method || "GET", credentials: "same-origin", headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  if (!response.ok) {
    let message = `Eroare ${response.status}.`;
    try { message = (await response.json()).error || message; } catch {}
    if (response.status === 401 && !url.endsWith("/login")) { state.csrf = ""; renderLogin("Sesiunea a expirat. Intră din nou."); }
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

function formatPrice(minor) { return `${(Number(minor || 0) / 100).toLocaleString("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lei`; }
function formatDuration(seconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
  if (safeSeconds < 60) return `${safeSeconds} sec`;
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds % 60;
  return remainder ? `${minutes} min ${remainder} sec` : `${minutes} min`;
}
function slugify(value) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function escapeHTML(value) { return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }
function toast(message, error = false) { const item = document.createElement("div"); item.className = `toast${error ? " error" : ""}`; item.textContent = message; noticeRegion.append(item); window.setTimeout(() => item.remove(), 3500); }
