const DATA_FILES = {
  products: "data/products.json",
  categories: "data/categories.json",
  brands: "data/brands.json",
  pages: "data/pages.json",
};

const STORAGE_KEYS = {
  cart: "beicustil-demo-cart-v1",
  favorites: "beicustil-demo-favorites-v1",
  age: "beicustil-age-confirmed-v1",
  orders: "beicustil-demo-orders-v1",
  discovery: "beicustil-discovery-v1",
};

const DEFAULT_SITE_SETTINGS = {
  announcement: "Vinuri alese cu grijă · 18+ · Consumă responsabil",
  heroEyebrow: "O colecție aleasă cu grijă",
  heroTitle: "Bunul gust\nse împarte.",
  heroCopy: "Vinuri de poveste, spirtoase de colecție și mici descoperiri pentru întâlniri de ținut minte.",
  wine: "#6b1d2e",
  gold: "#c9a96e",
  freeShippingFromLei: 500,
};

const PAGE_SIZE = 24;
const state = {
  products: [],
  categories: [],
  brands: [],
  pages: [],
  cart: normalizeCart(readStorage(STORAGE_KEYS.cart, [])),
  favorites: normalizeStringList(readStorage(STORAGE_KEYS.favorites, [])),
  orders: normalizeOrders(readStorage(STORAGE_KEYS.orders, [])),
  discovery: normalizeDiscovery(readStorage(STORAGE_KEYS.discovery, {})),
  settings: { ...DEFAULT_SITE_SETTINGS },
  producerImages: {},
  productDwellTimer: 0,
  productDwellStarted: 0,
  productDwellRemaining: 18000,
  productDwellProductId: "",
  analyticsPath: "",
  analyticsStartedAt: 0,
  cartDrawerCloseTimer: 0,
  cartDrawerOpenFrame: 0,
};

const app = document.querySelector("#app");
const toastRegion = document.querySelector("#toast-region");
const ageOverlay = document.querySelector("#age-overlay");
const localApiEnabled = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const localAdminLink = document.querySelector("#local-admin-link");
let revealObserver = null;

if (localAdminLink) localAdminLink.hidden = !localApiEnabled;
document.querySelector("#current-year").textContent = String(new Date().getFullYear());
document.querySelector("#age-confirm").addEventListener("click", confirmAge);
ageOverlay.addEventListener("keydown", (event) => {
  if (event.key !== "Tab" || ageOverlay.hidden) return;
  const controls = [...ageOverlay.querySelectorAll("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((item) => !item.disabled);
  if (!controls.length) return;
  if (event.shiftKey && document.activeElement === controls[0]) {
    event.preventDefault();
    controls[controls.length - 1].focus();
  } else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) {
    event.preventDefault();
    controls[0].focus();
  }
});
document.querySelector("#age-decline").addEventListener("click", () => {
  ageOverlay.innerHTML = '<section class="age-dialog" role="dialog" aria-modal="true"><span class="age-monogram" aria-hidden="true">B</span><h2>Ne pare r\u0103u.</h2><p>Acest magazin este destinat doar persoanelor cu v\xe2rsta de peste 18 ani.</p><button class="button button-dark" type="button" data-action="age-exit">\xcenchide</button></section>';
  ageOverlay.querySelector("[data-action='age-exit']")?.focus();
});
document.querySelector("#mobile-menu-button").addEventListener("click", toggleMobileMenu);
document.querySelector("#mobile-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) closeMobileMenu();
});
document.querySelector("#mobile-menu-backdrop").addEventListener("click", closeMobileMenu);
document.querySelector("#cart-drawer-backdrop").addEventListener("click", (event) => {
  if (event.target.id === "cart-drawer-backdrop") closeCartDrawer();
});
document.addEventListener("keydown", handleOverlayKeys);
document.addEventListener("visibilitychange", handleProductVisibilityChange);
document.addEventListener("visibilitychange", handleAnalyticsVisibilityChange);
window.addEventListener("pagehide", flushAnalyticsDuration);
document.querySelector("#header-search").addEventListener("submit", (event) => {
  event.preventDefault();
  const query = document.querySelector("#header-query").value.trim();
  navigate(query ? `/shop?q=${encodeURIComponent(query)}` : "/shop");
});
document.addEventListener("click", handleClick);
document.addEventListener("change", handleChange);
document.addEventListener("input", handleInput);
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
window.addEventListener("hashchange", () => {
  const useViewTransition = document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const updateRoute = () => {
    closeCartDrawer(true, false);
    window.scrollTo(0, 0);
    render({ animateRoute: !useViewTransition });
  };
  if (useViewTransition) {
    document.startViewTransition(updateRoute);
  } else updateRoute();
});

loadStorefront();

async function loadStorefront() {
  try {
    const [products, categories, brands, pages] = await Promise.all(
      Object.entries(DATA_FILES).map(async ([key, url]) => {
        let response;
        if (key === "products" && localApiEnabled) {
          response = await fetch("/api/catalog/products").catch(() => null);
        }
        if (!response?.ok) response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${url} (${response.status}).`);
        return [key, await response.json()];
      }),
    );
    const data = Object.fromEntries([products, categories, brands, pages]);
    state.products = data.products;
    state.categories = data.categories;
    state.brands = data.brands;
    state.pages = data.pages;
    const productIds = new Set(state.products.map((product) => String(product.id)));
    const previousCartLength = state.cart.length;
    state.cart = state.cart.filter((entry) => productIds.has(String(entry.id)));
    if (state.cart.length !== previousCartLength) saveStorage(STORAGE_KEYS.cart, state.cart);
    if (localApiEnabled) {
      try {
        const settingsResponse = await fetch("/api/store/settings");
        if (settingsResponse.ok) state.settings = { ...DEFAULT_SITE_SETTINGS, ...await settingsResponse.json() };
      } catch { /* The static JSON storefront remains usable without local settings. */ }
    }
    try {
      const producerResponse = await fetch("assets/producers/manifest.json");
      if (producerResponse.ok) state.producerImages = await producerResponse.json();
    } catch { state.producerImages = {}; }
    applySiteSettings();
    if (!Array.isArray(state.products) || state.products.length === 0) {
      throw new Error("The product catalogue is empty. Run scripts/scrape_catalog.py and reload.");
    }
    updateCartCount();
    render();
    if (state.cart.length !== previousCartLength) showToast("Am actualizat coșul: un produs nu mai este în catalog.");
    if (!hasConfirmedAge()) {
      ageOverlay.hidden = false;
      document.querySelector("#age-confirm").focus();
    }
  } catch (error) {
    console.error("Storefront data could not be loaded:", error);
    app.innerHTML = `<section class="content-page page-shell"><p class="eyebrow">Demo setup</p><h1 class="display-title">Catalogul nu este disponibil.</h1><p class="page-copy">Nu am putut încărca datele locale ale magazinului. Verifică dacă fișierele din <code>data/</code> există și pornește serverul cu <code>python server.py</code>.</p><pre class="page-alert">${escapeHTML(error.message)}</pre><p><a class="button button-dark" href="README.md">Citește instrucțiunile</a></p></section>`;
  }
}

function readStorage(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : fallback;
  } catch (error) {
    console.error(`Unable to read local demo storage (${key}):`, error);
    return fallback;
  }
}

function normalizeCart(value) {
  if (!Array.isArray(value)) return [];
  const quantities = new Map();
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || entry.id === undefined || entry.id === null) continue;
    const id = String(entry.id).trim();
    const quantity = Number(entry.quantity);
    if (!id || !Number.isFinite(quantity) || quantity < 1) continue;
    quantities.set(id, Math.min(99, (quantities.get(id) || 0) + Math.floor(quantity)));
  }
  return [...quantities].map(([id, quantity]) => ({ id, quantity }));
}

function normalizeStringList(value) {
  return Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === "string" || typeof item === "number").map(String).map((item) => item.trim()).filter(Boolean))] : [];
}

function normalizeOrders(value) {
  return Array.isArray(value) ? value.filter((order) => order && typeof order === "object" && !Array.isArray(order)).slice(-100) : [];
}

function normalizeDiscovery(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const categories = {};
  if (source.categories && typeof source.categories === "object" && !Array.isArray(source.categories)) {
    for (const [key, score] of Object.entries(source.categories)) {
      const number = Number(score);
      if (key && Number.isFinite(number) && number > 0) categories[key] = Math.min(20, number);
    }
  }
  const viewed = Array.isArray(source.viewed) ? source.viewed
    .filter((item) => item && typeof item === "object" && item.id !== undefined && item.id !== null)
    .map((item) => {
      const price = Number(item.price);
      const at = Number(item.at);
      return {
        id: String(item.id),
        price: Number.isFinite(price) ? Math.max(0, price) : 0,
        at: Number.isFinite(at) ? Math.max(0, at) : 0,
      };
    })
    .slice(0, 20) : [];
  const average = Number(source.averagePriceMinor);
  const viewedAverage = viewed.length ? Math.round(viewed.reduce((sum, item) => sum + item.price, 0) / viewed.length) : 0;
  return {
    categories,
    viewed,
    averagePriceMinor: Number.isFinite(average) && average > 0 ? average : viewedAverage,
    preferences: normalizeStringList(source.preferences),
  };
}

function hasConfirmedAge() {
  try { return localStorage.getItem(STORAGE_KEYS.age) === "yes"; }
  catch { return false; }
}

function saveStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Unable to save local demo storage (${key}):`, error);
    showToast("Browserul nu a putut salva modificarea. Verifică spațiul disponibil.");
    return false;
  }
}

function confirmAge() {
  try {
    localStorage.setItem(STORAGE_KEYS.age, "yes");
  } catch (error) {
    console.error("Unable to save age confirmation:", error);
    showToast("Confirmarea vârstei nu a putut fi salvată în browser.");
  }
  ageOverlay.hidden = true;
  app.focus({ preventScroll: true });
  const homeHero = app.querySelector(".home-hero");
  if (homeHero) {
    homeHero.classList.remove("is-entering");
    void homeHero.offsetWidth;
    homeHero.classList.add("is-entering");
  }
}

function toggleMobileMenu() {
  const button = document.querySelector("#mobile-menu-button");
  const menu = document.querySelector("#mobile-nav");
  const expanded = button.getAttribute("aria-expanded") === "true";
  if (expanded) closeMobileMenu();
  else {
    const panelTop = `${button.getBoundingClientRect().bottom}px`;
    document.documentElement.style.setProperty("--mobile-panel-top", panelTop);
    button.setAttribute("aria-expanded", "true");
    button.setAttribute("aria-label", "Închide meniul");
    menu.setAttribute("aria-hidden", "false");
    menu.inert = false;
    menu.classList.add("is-open");
    document.querySelector("#mobile-menu-backdrop").hidden = false;
    document.body.classList.add("overlay-open");
    window.setTimeout(() => menu.querySelector("a")?.focus(), 30);
  }
}

function closeMobileMenu() {
  const button = document.querySelector("#mobile-menu-button");
  const menu = document.querySelector("#mobile-nav");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", "Deschide meniul");
  menu.setAttribute("aria-hidden", "true");
  menu.inert = true;
  menu.classList.remove("is-open");
  document.querySelector("#mobile-menu-backdrop").hidden = true;
  document.body.classList.remove("overlay-open");
  document.documentElement.style.removeProperty("--mobile-panel-top");
}

function navigate(path) {
  closeCartDrawer(true, false);
  closeMobileMenu();
  const nextHash = path.startsWith("/") ? `#${path}` : `#/${path}`;
  if (window.location.hash === nextHash) {
    window.scrollTo(0, 0);
    render();
    return;
  }
  window.location.hash = nextHash;
}

function routeParts() {
  const [path = "/", ...queryParts] = window.location.hash.slice(1).split("?");
  const query = new URLSearchParams(queryParts.join("?"));
  return { path: path || "/", query };
}

function trackPageView(path) {
  if (state.analyticsPath === path) return;
  flushAnalyticsDuration();
  state.analyticsPath = path;
  state.analyticsStartedAt = document.visibilityState === "visible" ? Date.now() : 0;
  recordAnalyticsEvent("page_view", path);
  if (path.startsWith("/product/")) recordAnalyticsEvent("product_view", path);
  if (path === "/checkout") recordAnalyticsEvent("checkout_start", path);
}

function recordAnalyticsEvent(event, path = state.analyticsPath, durationSeconds = 0) {
  if (!localApiEnabled) return;
  fetch("/api/analytics", {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, path, durationSeconds }),
  }).then((response) => {
    if (!response.ok) console.warn(`Aggregate analytics event was not recorded (${response.status}).`);
  }).catch((error) => console.warn("Aggregate analytics event could not be recorded:", error));
}

function flushAnalyticsDuration() {
  if (!state.analyticsPath || !state.analyticsStartedAt) return;
  const durationSeconds = Math.min(86_400, Math.floor((Date.now() - state.analyticsStartedAt) / 1000));
  state.analyticsStartedAt = 0;
  if (durationSeconds > 0) recordAnalyticsEvent("page_duration", state.analyticsPath, durationSeconds);
}

function handleAnalyticsVisibilityChange() {
  if (document.visibilityState === "hidden") flushAnalyticsDuration();
  else if (state.analyticsPath && !state.analyticsStartedAt) state.analyticsStartedAt = Date.now();
}

function render({ animateRoute = true } = {}) {
  if (!state.products.length) return;
  const { path, query } = routeParts();
  trackPageView(path);
  if (!path.startsWith("/product/")) clearProductDwell();
  document.querySelector("#header-query").value = path.startsWith("/shop") ? query.get("q") || "" : "";
  if (path === "/" || path === "") renderHome();
  else if (path === "/shop" || path.startsWith("/shop/")) renderShop(query);
  else if (path.startsWith("/product/")) renderProduct(path.slice("/product/".length));
  else if (path === "/cart") renderCart();
  else if (path === "/checkout") renderCheckout();
  else if (path === "/favorites") renderFavorites();
  else if (path === "/discover") renderPairingGuide(query);
  else if (path.startsWith("/category/")) renderCategory(path.slice("/category/".length), query);
  else if (path.startsWith("/brand/")) renderBrand(path.slice("/brand/".length), query);
  else if (path.startsWith("/tag/")) renderTag(path.slice("/tag/".length), query);
  else if (path.startsWith("/page/")) {
    renderContentPage(path.slice("/page/".length));
    attachCurrentPolicyLink(path.slice("/page/".length));
    attachImageFallbacks();
  }
  else renderNotFound();
  updateActiveNavigation(path);
  document.title = `${pageTitle(path)} | BeiCuStil`;
  app.classList.remove("route-enter");
  if (animateRoute) {
    void app.offsetWidth;
    app.classList.add("route-enter");
  }
  observePageReveals();
}

function observePageReveals() {
  if (revealObserver) revealObserver.disconnect();
  const targets = app.querySelectorAll(".section, .home-brands, .trust-strip, .feature-band, .content-page, .pairing-layout, .checkout-layout, .cart-layout");
  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  revealObserver = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0.06, rootMargin: "0px 0px -24px 0px" });
  targets.forEach((target) => {
    target.classList.add("reveal-on-scroll");
    revealObserver.observe(target);
  });
}

function renderHome({ animateIntro = true, tasteFeedback = "" } = {}) {
  const popular = selectFeaturedProducts();
  const featuredIds = new Set(popular.map((product) => String(product.id)));
  const saleProducts = rankProducts(state.products.filter((product) => product.onSale && product.inStock && product.purchasable !== false && !featuredIds.has(String(product.id)))).slice(0, 4);
  const categories = featuredCategories();
  const categoryHighlights = selectCategoryHighlights(categories);
  const preferences = Array.isArray(state.discovery.preferences) ? state.discovery.preferences : [];
  const selectedCategories = categories.filter((category) => preferences.includes(category.slug));
  const selectedTaste = formatNaturalList(selectedCategories.map((category) => category.name));
  const personalized = preferences.length > 0 || Object.values(state.discovery.categories || {}).some((score) => Number(score) > 0);
  const recommendationTitle = selectedCategories.length
    ? "O selecție pe gustul tău."
    : personalized ? "Descoperă următoarea ta poveste." : "Etichete alese cu grijă.";
  const tailoredRecommendation = selectedCategories.length
    ? `Ai ales ${escapeHTML(selectedTaste)}. Am pregătit câteva opțiuni în direcția aceasta.`
    : personalized
      ? "Am pregătit câteva idei inspirate de produsele pe care le-ai explorat."
      : "Alege ce-ți place, iar noi îți pregătim câteva idei pe măsură.";
  const welcomeTitle = personalized ? "Mica ta selecție" : "Bine ai venit";
  const welcomeCopy = selectedCategories.length
    ? `Pornim de la ${selectedTaste}.`
    : personalized ? "Am păstrat câteva idei pornind de la ce ai răsfoit." : "Hai să găsim ceva frumos de împărțit.";
  const tasteStatus = tasteFeedback === "reset"
    ? "Am resetat sugestiile. Poți alege din nou oricând."
    : tasteFeedback === "updated"
      ? selectedCategories.length ? `Sugestiile tale sunt pregătite pentru ${selectedTaste}.` : "Am revenit la selecția noastră atent aleasă."
      : selectedCategories.length ? `Selecție pentru ${selectedTaste}. Schimbă categoriile oricând.`
        : personalized ? "Am pornit de la ce ai răsfoit. Alege și o categorie ca să rafinăm selecția."
          : "Alege una sau mai multe categorii, apoi descoperă selecția ta.";
  const storySlugs = ["top-10-feteasca-alba", "top-10-tamaioasa-romaneasca", "top-10-cognac-vsop"];
  const stories = storySlugs.map((slug) => state.pages.find((page) => page.slug === slug)).filter(Boolean);
  const producerSlugs = [
    "1000-de-chipuri", "crama-alira", "aurelia-visinescu-domeniile-sahateni",
    "crama-avincis", "balla-geza", "crama-basilescu", "crama-bauer",
    "beciul-domnesc", "budureasca", "carastelec", "davino", "domeniul-bogdan",
  ];
  const featuredBrands = producerSlugs
    .map((slug) => state.brands.find((brand) => brand.slug === slug))
    .filter((brand) => brand && state.producerImages[brand.slug]);
  const producerCards = featuredBrands.map((brand) => {
    const image = state.producerImages[brand.slug];
    return `<a class="home-brand-card" href="#/shop?brand=${encodeURIComponent(brand.id)}" aria-label="Explorează produsele ${escapeHTML(brand.name)}">
      <img src="assets/producers/${escapeHTML(image)}" alt="" loading="lazy" decoding="async" width="250" height="250">
      <span>${escapeHTML(brand.name)}</span>
    </a>`;
  }).join("");
  const campaigns = [
    { image: "miorita-campaign.webp", alt: "Miorița — cumperi 2, primești 3", label: "Vezi oferta Miorița" },
    { image: "grand-reserve-campaign.jpg", alt: "Pachete speciale Grand Reserve", label: "Descoperă Grand Reserve" },
    { image: "rose-verite-campaign.jpg", alt: "Pachete speciale Rosé Verité", label: "Descoperă Rosé Verité" },
  ];
  const campaignCards = campaigns.map((campaign) => `<a class="home-campaign-card" href="#/shop?sale=1" aria-label="${escapeHTML(campaign.label)}">
    <img src="assets/campaigns/${escapeHTML(campaign.image)}" alt="${escapeHTML(campaign.alt)}" loading="lazy" decoding="async" width="983" height="534">
    <span>${escapeHTML(campaign.label)} <i aria-hidden="true">↗</i></span>
  </a>`).join("");
  const heroTitle = escapeHTML(state.settings.heroTitle).split(String.fromCharCode(10)).map((line, index) => `<span${index === 1 ? ' class="home-hero-title-accent"' : ""}>${line}</span>`).join("<br>");
  app.innerHTML = `
    <section class="home-hero${animateIntro ? " is-entering" : ""}">
      <div class="home-hero-inner">
        <div class="home-hero-copy">
          <p class="home-hero-kicker"><span>${escapeHTML(state.settings.heroEyebrow)}</span><i aria-hidden="true"></i><span>BEICUSTIL · DIN 2016</span></p>
          <h1>${heroTitle}</h1>
          <p class="home-hero-description">${escapeHTML(state.settings.heroCopy)}</p>
          <div class="home-hero-actions"><a class="button button-dark" href="#/shop">Descoperă magazinul <span aria-hidden="true">↗</span></a><a class="home-hero-secondary" href="#/shop?sale=1">Vezi ofertele <span aria-hidden="true">→</span></a></div>
          <div class="home-hero-signature"><span class="home-hero-seal" aria-hidden="true">B</span><span>Etichete alese cu grijă<br><strong>Povești de împărțit</strong></span></div>
        </div>
        <figure class="home-hero-art">
          <img src="assets/illustrations/hero-wine-flow.jpeg?v=2026-12-home-redesign-1" alt="Vinul și culoarea rubinie care inspiră selecția BeiCuStil" width="768" height="1024" fetchpriority="high">
          <figcaption><span>SELECȚIA BEICUSTIL</span><strong>Un gust bun<br>adună oamenii.</strong></figcaption>
        </figure>
      </div>
    </section>
    <section class="trust-strip" aria-label="Avantaje">
      <div class="trust-item"><span class="trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2.8 14.2 9.8 21.2 12 14.2 14.2 12 21.2 9.8 14.2 2.8 12 9.8 9.8 12 2.8Z"/></svg></span><div><strong>Livrare rapidă</strong><span>Cu grijă până la tine</span></div></div>
      <div class="trust-item"><span class="trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m3.5 8 8.5-4.5L20.5 8 12 12.5 3.5 8Z"/><path d="M3.5 8v8L12 20.5l8.5-4.5V8M12 12.5v8"/></svg></span><div><strong>Ambalaj în siguranță</strong><span>Fiecare sticlă protejată</span></div></div>
      <div class="trust-item"><span class="trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 9 9-9 9-9-9 9-9Z"/><path d="m8.5 12 2.3 2.3 4.8-5"/></svg></span><div><strong>Selecție autentică</strong><span>Produse atent alese</span></div></div>
      <div class="trust-item"><span class="trust-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 1-2.2-5.5L20 8"/><path d="M20 3v5h-5"/></svg></span><div><strong>Retur extins</strong><span>Informații în pagina de retur</span></div></div>
    </section>
    <section class="section page-shell home-categories">
      <div class="section-heading"><div><p class="eyebrow">Categorii produse</p><h2>Explorează selecția.</h2><p>De la vinurile pentru o cină lungă la distilate și daruri cu personalitate.</p></div><a class="text-link" href="#/shop">Vezi toate produsele <span aria-hidden="true">↗</span></a></div>
      <div class="category-grid">${categories.map((category, index) => categoryCard(category, categoryHighlights[index])).join("")}</div>
    </section>
    <section class="section section-soft home-recommendations">
      <div class="page-shell">
        <div class="section-heading"><div><p class="eyebrow">${personalized ? "O selecție pe gustul tău" : "Alese cu grijă"}</p><h2>${recommendationTitle}</h2><p>${tailoredRecommendation}</p></div><a class="text-link" href="#/shop">Răsfoiește magazinul <span aria-hidden="true">↗</span></a></div>
        <div class="home-personalizer${tasteFeedback ? " is-updating" : ""}">
          <div class="home-personalizer-copy"><strong>Ce ți-ar plăcea astăzi?</strong><span>Alege una sau mai multe categorii și potrivim selecția.</span></div>
          <div class="taste-chip-list" role="group" aria-label="Personalizează recomandările">
            ${categories.map((category) => `<button class="taste-chip${preferences.includes(category.slug) ? " is-selected" : ""}" type="button" data-action="home-taste" data-slug="${escapeHTML(category.slug)}" aria-pressed="${preferences.includes(category.slug)}">${escapeHTML(category.name)}<span aria-hidden="true">${preferences.includes(category.slug) ? "✓" : "+"}</span></button>`).join("")}
            ${personalized ? '<button class="taste-reset" type="button" data-action="clear-taste">Resetează sugestiile</button>' : ""}
          </div>
          <p class="personalizer-status" role="status" aria-live="polite">${escapeHTML(tasteStatus)}</p>
          <small class="personalizer-note">Sugestiile se adaptează doar în acest browser; preferințele nu sunt trimise nicăieri.</small>
        </div>
        <div class="product-grid">${popular.map(productCard).join("")}</div>
      </div>
    </section>
    <section class="section page-shell home-campaigns">
      <div class="section-heading"><div><p class="eyebrow">Promoții și cadouri</p><h2>Un motiv în plus să sărbătorești.</h2><p>Descoperă campaniile și pachetele speciale din selecția BeiCuStil.</p></div><a class="text-link" href="#/shop?sale=1">Vezi toate ofertele <span aria-hidden="true">↗</span></a></div>
      <div class="home-campaign-grid">${campaignCards}</div>
    </section>
    ${saleProducts.length ? `<section class="section section-soft home-offers">
      <div class="page-shell">
        <div class="section-heading"><div><p class="eyebrow">Reduceri active</p><h2>Oferte bune, alese cu grijă.</h2><p>Etichete speciale la prețuri actualizate din catalog.</p></div><a class="text-link" href="#/shop?sale=1">Descoperă toate reducerile <span aria-hidden="true">↗</span></a></div>
        <div class="home-offers-products product-grid">${saleProducts.map(productCard).join("")}</div>
      </div>
    </section>` : ""}
    <section class="section page-shell home-journal">
      <div class="section-heading"><div><p class="eyebrow">Top produse</p><h2>Recomandări de la BeiCuStil.</h2><p>Ghiduri și selecții care te ajută să găsești următoarea sticlă preferată.</p></div><a class="text-link" href="#/page/topuri">Vezi toate topurile <span aria-hidden="true">↗</span></a></div>
      <div class="journal-grid">${(stories.length ? stories : state.pages.filter((page) => page.type === "post").slice(0, 3)).map(storyCard).join("") || '<a class="journal-card" href="#/page/topuri"><span class="journal-card-image"><span class="journal-card-fallback" aria-hidden="true">B</span></span><span class="journal-card-copy"><span class="eyebrow">Selecție · BeiCuStil</span><h3>Descoperă topurile BeiCuStil</h3><span class="journal-card-excerpt">Recomandări pentru următoarea ta ocazie.</span><span class="journal-card-link">Vezi toate topurile <i aria-hidden="true">↗</i></span></span></a>'}</div>
    </section>
    <section class="home-brands" aria-label="Producători selectați">
      <div class="home-brands-heading"><p class="eyebrow">Din România și din lume</p><h2>Producători pe care îi îndrăgim.</h2><a class="text-link" href="#/page/crame">Cunoaște toate cramele <span aria-hidden="true">↗</span></a></div>
      <div class="home-brand-grid">${producerCards}</div>
    </section>`;
  const welcomeSignature = app.querySelector(".home-hero-signature > span:last-child");
  if (welcomeSignature) {
    welcomeSignature.classList.add("home-welcome-copy");
    welcomeSignature.innerHTML = `<span>${escapeHTML(welcomeTitle)}</span><strong>${escapeHTML(welcomeCopy)}</strong>`;
  }
  attachImageFallbacks();
}

function featuredCategories() {
  const preferred = ["vinuri", "spirits", "vinuri-rose", "cutii-vin-personalizate"];
  const found = preferred.map((slug) => state.categories.find((category) => category.slug === slug)).filter(Boolean);
  const remaining = state.categories.filter((category) => !found.some((item) => item.id === category.id) && !category.parent && Number(category.count) > 0).sort((a, b) => Number(b.count) - Number(a.count));
  return [...found, ...remaining].slice(0, 4);
}

function formatNaturalList(items) {
  const values = items.filter(Boolean);
  if (values.length < 2) return values[0] || "";
  return `${values.slice(0, -1).join(", ")} și ${values[values.length - 1]}`;
}

function selectCategoryHighlights(categories) {
  const showcase = {
    vinuri: ["gitana-lupi", "davino-flamboyant", "tenuta-ulisse-unico-pecorino-premium"],
    spirits: ["martell-xo-0-7l", "yeni-raki-0-7l", "cardenal-mendoza-angelus-0-7l"],
    "vinuri-rose": ["cotnari-naiv-busuioaca-de-bohotin", "domaines-ott-bandol-ros-aoc", "chateau-minuty-prestige-rose"],
    "cutii-vin-personalizate": ["blue-nun-gold-edition-24k-rose-spumant-lingou", "blue-nun-gold-edition-24k-spumant-mini-0-2-l", "blue-nun-24k-gold-premium"],
  };
  const used = new Set();
  return categories.map((category) => {
    const matching = state.products.filter((product) => product.inStock && product.purchasable !== false && product.images?.[0]?.url && (product.categories || []).some((item) => String(item.id) === String(category.id) || item.slug === category.slug));
    const ranked = rankProducts(matching);
    const preferred = (showcase[category.slug] || []).map((slug) => state.products.find((item) => item.slug === slug)).find((item) => item && matching.some((candidate) => candidate.id === item.id) && !used.has(String(item.id)));
    const product = preferred || ranked.find((item) => !used.has(String(item.id))) || ranked[0] || null;
    if (product) used.add(String(product.id));
    return product;
  });
}

function categoryCard(category, product = null) {
  const image = productCardImage(product);
  return `<a class="category-card" href="#/category/${encodeURIComponent(category.slug)}" aria-label="Exploreaz&#259; categoria ${escapeHTML(category.name)}, ${formatCount(category.count)} produse">
    ${image ? `<img class="category-art" src="${escapeHTML(image)}" alt="" loading="lazy" decoding="async" width="720" height="720">` : '<span class="category-art-fallback" aria-hidden="true">&#10022;</span>'}
    <div class="category-card-content"><span class="category-count">${formatCount(category.count)} produse</span><h3>${escapeHTML(category.name)}</h3><span class="category-action">Vezi selec&#539;ia <i aria-hidden="true">↗</i></span></div>
  </a>`;
}

function selectFeaturedProducts() {
  const profile = state.discovery || {};
  const interested = Object.entries(profile.categories || {}).filter(([, score]) => Number(score) > 0);
  const preferences = Array.isArray(profile.preferences) ? profile.preferences : [];
  const cartIds = new Set(state.cart.map((item) => String(item.id)));
  const favoriteIds = new Set(state.favorites.map(String));
  const viewedIds = new Set((Array.isArray(profile.viewed) ? profile.viewed : []).slice(0, 8).map((item) => String(item.id)));
  if (interested.length || preferences.length) {
    const priceTarget = Number(profile.averagePriceMinor || 0);
    const preferred = new Map(interested);
    return state.products
      .filter((product) => product.inStock && product.purchasable !== false && !cartIds.has(String(product.id)) && !favoriteIds.has(String(product.id)))
      .map((product) => {
        const categoryKeys = (product.categories || []).map((category) => String(category.slug || category.id));
        const categoryScore = categoryKeys.reduce((sum, key) => sum + Number(preferred.get(key) || 0) * 0.8, 0);
        const preferenceScore = categoryKeys.some((key) => preferences.includes(key)) ? 30 : 0;
        const price = Number(product.priceMinor || 0);
        const priceScore = priceTarget ? Math.max(0, 3 - Math.abs(price - priceTarget) / priceTarget * 4) : 0;
        const qualityScore = Math.min(Number(product.rating || 0), 5) * 0.15;
        const viewedPenalty = viewedIds.has(String(product.id)) ? 2 : 0;
        return { product, score: preferenceScore + categoryScore + priceScore + qualityScore - viewedPenalty };
      })
      .sort((a, b) => b.score - a.score || Number(b.product.reviewCount || 0) - Number(a.product.reviewCount || 0))
      .slice(0, 8).map(({ product }) => product);
  }
  const featuredSlugs = [
    "domeniile-urlati-frizzante-pelin-rose-de-urlati", "armagnac-1973-de-montal-vintage-0-7l",
    "bottega-gold-prosecco", "lagavulin-16-ani-0-7l", "gitana-lupi", "davino-flamboyant",
    "gautier-extra-0-7l", "clase-azul-reposado-0-7l", "lechburg-lechinta-gewurztraminer-bio",
    "petro-vaselo-ovas", "tenuta-ulisse-unico-pecorino-premium", "martell-xo-0-7l",
  ];
  const bySlug = new Map(state.products.map((product) => [product.slug, product]));
  const matches = featuredSlugs.map((slug) => bySlug.get(slug)).filter((product) => product?.inStock && product.purchasable !== false);
  return matches.length >= 4 ? matches.slice(0, 8) : [...matches, ...rankProducts(state.products).filter((product) => product.inStock && product.purchasable !== false && !matches.includes(product))].slice(0, 8);
}

function rankProducts(products) {
  return [...products].sort((a, b) => Number(b.reviewCount || 0) - Number(a.reviewCount || 0) || Number(b.rating || 0) - Number(a.rating || 0) || a.name.localeCompare(b.name, "ro"));
}

function productCardImage(product) {
  return product?.images?.[0]?.url || product?.images?.[0]?.thumbnail || "";
}

function productCard(product) {
  const favorite = state.favorites.includes(String(product.id));
  const image = productCardImage(product);
  const badge = !product.inStock ? '<span class="product-badge out">Stoc epuizat</span>' : product.onSale ? '<span class="product-badge">Ofert&#259;</span>' : "";
  const rating = Number(product.rating || 0);
  const reviews = Number(product.reviewCount || 0);
  const ratingMarkup = rating > 0 && reviews > 0 ? `<p class="product-rating" aria-label="Evaluare ${escapeHTML(rating)} din 5, ${formatCount(reviews)} recenzii"><span aria-hidden="true">&#9733;</span> ${escapeHTML(rating)} <small>(${formatCount(reviews)})</small></p>` : "";
  const available = Boolean(product.inStock && product.purchasable !== false);
  return `<article class="product-card">
    <div class="product-media">${badge}<button class="product-favorite${favorite ? " selected" : ""}" type="button" data-action="favorite" data-id="${escapeHTML(product.id)}" aria-pressed="${favorite}" aria-label="${favorite ? "Elimin&#259; din favorite" : "Adaug&#259; la favorite"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.6c0 5.2-8.8 11-8.8 11s-8.8-5.8-8.8-11A4.6 4.6 0 0 1 12 6.2a4.6 4.6 0 0 1 8.8 2.4Z"></path></svg></button>
      <a href="#/product/${encodeURIComponent(product.slug)}" tabindex="-1" aria-hidden="true">${image ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" decoding="async" width="720" height="720">` : '<span class="product-image-placeholder"><svg viewBox="0 0 100 200" aria-hidden="true"><path d="M39 10h22v28c0 12 22 17 22 42v89c0 15-12 25-26 25H43c-14 0-26-10-26-25V80c0-25 22-30 22-42V10Z"/><path d="M28 103h44v42H28z"/></svg><span>Imagine indisponibil&#259;</span></span>'}</a>
    </div>
    <div class="product-info"><p class="product-brand">${escapeHTML(primaryBrand(product))}</p><a class="product-title" href="#/product/${encodeURIComponent(product.slug)}">${escapeHTML(product.name)}</a>${ratingMarkup}<div class="product-price">${product.onSale && product.regularPriceMinor > product.priceMinor ? `<span class="old-price">${formatPrice(product.regularPriceMinor)}</span>` : ""}<span>${formatPrice(product.priceMinor)}</span></div><button class="product-quick-add" type="button" data-action="add" data-id="${escapeHTML(product.id)}" ${available ? "" : "disabled"}>${available ? "Adaug&#259; &#238;n co&#537;" : "Indisponibil"}</button></div>
  </article>`;
}

function renderShop(query = new URLSearchParams()) {
  const selectedCategory = query.get("category") || "";
  const selectedBrand = query.get("brand") || "";
  const searchQuery = (query.get("q") || "").trim();
  const pageNumber = safePageNumber(query.get("page"));
  const visibleProducts = filterProducts(state.products, {
    category: selectedCategory,
    brand: selectedBrand,
    query: searchQuery,
    sale: query.get("sale") === "1",
    min: query.get("min") || "",
    max: query.get("max") || "",
    sort: query.get("sort") || "popular",
  });
  const pages = Math.max(1, Math.ceil(visibleProducts.length / PAGE_SIZE));
  const currentPage = Math.min(pageNumber, pages);
  const products = visibleProducts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const categories = state.categories.filter((category) => Number(category.count) > 0).sort((a, b) => a.name.localeCompare(b.name, "ro"));
  const brandOptions = [...state.brands].sort((a, b) => a.name.localeCompare(b.name, "ro"));
  app.innerHTML = `
    <section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>Magazin</span></div><p class="eyebrow">Selecția BeiCuStil</p><h1 class="display-title">Băuturi alese.<br>Momente de neuitat.</h1></div></section>
    <section class="page-shell shop-layout">
      <aside class="shop-sidebar" aria-label="Filtrează produsele"><h2 class="filter-title">Filtrează</h2>
        <div class="filter-group"><h3>Categorie</h3><select id="filter-category"><option value="">Toate categoriile</option>${categories.map((category) => `<option value="${escapeHTML(category.slug)}" ${selectedCategory === category.slug ? "selected" : ""}>${escapeHTML(category.name)} (${formatCount(category.count)})</option>`).join("")}</select></div>
        <div class="filter-group"><h3>Producător</h3><select id="filter-brand"><option value="">Toți producătorii</option>${brandOptions.map((brand) => `<option value="${escapeHTML(brand.slug)}" ${selectedBrand === brand.slug ? "selected" : ""}>${escapeHTML(brand.name)}</option>`).join("")}</select></div>
        <div class="filter-group"><h3>Preț (lei)</h3><div class="price-range"><input id="filter-min" type="number" min="0" placeholder="Min." value="${escapeHTML(query.get("min") || "")}" aria-label="Preț minim"><input id="filter-max" type="number" min="0" placeholder="Max." value="${escapeHTML(query.get("max") || "")}" aria-label="Preț maxim"></div></div>
        <div class="filter-group"><h3>Oferte</h3><label class="filter-check"><input id="filter-sale" type="checkbox" ${query.get("sale") === "1" ? "checked" : ""}> Doar produse reduse</label></div>
      </aside>
      <div class="shop-results"><div class="shop-toolbar"><span class="result-count">${formatCount(visibleProducts.length)} produse găsite${searchQuery ? ` pentru „${escapeHTML(searchQuery)}”` : ""}</span><label class="shop-sort">Sortează după <select id="filter-sort"><option value="popular" ${query.get("sort") !== "price-asc" && query.get("sort") !== "price-desc" ? "selected" : ""}>Recomandate</option><option value="price-asc" ${query.get("sort") === "price-asc" ? "selected" : ""}>Preț crescător</option><option value="price-desc" ${query.get("sort") === "price-desc" ? "selected" : ""}>Preț descrescător</option></select></label></div>
        <div class="product-grid">${products.length ? products.map(productCard).join("") : '<p class="empty-products">Nu am găsit produse pentru această selecție. Încearcă să elimini câteva filtre.</p>'}</div>
        ${pagination(currentPage, pages)}
      </div>
    </section>`;
  attachImageFallbacks();
}

function renderPairingGuide(query = new URLSearchParams()) {
  const food = query.get("food") || "aperitiv";
  const style = query.get("style") || "match";
  const pairingNotes = {
    aperitiv: "Pentru începutul serii, bulele și aromele proaspete lasă loc pentru ce urmează.",
    fish: "Peștele și preparatele delicate pornesc frumos alături de vinuri albe seci sau spumante.",
    poultry: "Pentru pasăre, încearcă un alb cu structură sau un rosé sec, în funcție de sos și garnitură.",
    redmeat: "Preparatele cu carne roșie pot merge bine cu un vin roșu sec; ia în calcul intensitatea sosului.",
    cheese: "Platoul de brânzeturi e o invitație la explorare: gustă alături de un alb aromat sau un roșu echilibrat.",
    dessert: "Pentru desert, caută o sticlă cu un nivel de dulceață apropiat de preparat, ca vinul să nu pară prea aspru.",
    plantbased: "Legumele și ierburile proaspete pot cere un vin alb sau rosé cu aciditate și prospețime.",
  };
  const styleLabels = { match: "Potrivire ghidată de preparat", fresh: "Proaspăt și luminos", red: "Roșu și expresiv", bubbles: "Cu bule de sărbătoare", rose: "Rosé, lejer și versatil" };
  const defaultStyles = { aperitiv: "bubbles", fish: "fresh", poultry: "fresh", redmeat: "red", cheese: "fresh", dessert: "bubbles", plantbased: "fresh" };
  const pairingStyle = style === "match" ? (defaultStyles[food] || "fresh") : style;
  const filtered = state.products.filter((product) => product.inStock && product.purchasable !== false && (() => {
    const categories = (product.categories || []).map((item) => normalizeText(item.slug + " " + item.name)).join(" ");
    const color = normalizeText(productAttribute(product, "Culoare").join(" "));
    if (pairingStyle === "bubbles") return /spumant|spumante|prosecco|champagne|cava/.test(categories);
    if (pairingStyle === "red") return /vinuri rosii|vinuri-rosii/.test(categories) || /rosu|roșu/.test(color);
    if (pairingStyle === "rose") return /vinuri rose|vinuri-rose/.test(categories) || /rose|rosé/.test(color);
    return /vinuri albe|vinuri-albe/.test(categories) || /alb/.test(color);
  })());
  const products = (filtered.length ? rankProducts(filtered) : rankProducts(state.products.filter((product) => product.inStock && product.purchasable !== false))).slice(0, 4);
  const note = style === "match" ? (pairingNotes[food] || pairingNotes.aperitiv) : "Alege după intensitatea preparatului și a sosului; sugestiile sunt un punct de pornire, nu o regulă.";
  const explanation = filtered.length ? `Am ales câteva sticle ${styleLabels[pairingStyle]?.toLowerCase() || "din selecția noastră"} din catalogul disponibil.` : "Nu am găsit sticle disponibile exact în stilul ales; îți arăt câteva alternative din selecția prezentă.";
  app.innerHTML = `<section class="page-intro pairing-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>Ghid de asocieri</span></div><p class="eyebrow">Un mic ritual de alegere</p><h1 class="display-title">Ce punem<br><em>pe masă?</em></h1><p class="pairing-lede">Spune-ne ce ai pregătit și ce stil îți face cu ochiul. Îți întoarcem câteva idei din catalog, ca punct de plecare pentru seara ta.</p></div></section><section class="page-shell pairing-layout"><form class="pairing-controls" id="pairing-form"><p class="eyebrow">Povestea începe cu tine</p><div class="form-field"><label for="pairing-food">Ce vei servi?</label><select id="pairing-food" name="food">${[["aperitiv","Un aperitiv sau gustări"],["fish","Pește și fructe de mare"],["poultry","Pasăre"],["redmeat","Carne roșie"],["cheese","Brânzeturi"],["dessert","Desert"],["plantbased","Legume și preparate vegetale"]].map(([value,label])=>`<option value="${value}" ${food===value?"selected":""}>${label}</option>`).join("")}</select></div><div class="form-field"><label for="pairing-style">Ce stil preferi?</label><select id="pairing-style" name="style">${Object.entries(styleLabels).map(([value,label])=>`<option value="${value}" ${style===value?"selected":""}>${label}</option>`).join("")}</select></div><p class="pairing-note">${escapeHTML(note)}</p><span class="responsible-note">Idei orientative. Sosul, condimentele și preferințele personale schimbă asocierea. 18+ · Consumă responsabil.</span></form><div class="pairing-results" aria-live="polite"><div class="pairing-story"><p class="eyebrow">O recomandare pentru masa ta</p><h2>${escapeHTML(styleLabels[pairingStyle] || styleLabels.fresh)}</h2><p>${escapeHTML(explanation)} ${escapeHTML(note)}</p></div><div class="product-grid">${products.map(productCard).join("") || '<p class="empty-products">Nu sunt produse disponibile pentru această selecție. <a href="#/shop">Răsfoiește tot magazinul</a>.</p>'}</div><a class="text-link pairing-more" href="#/shop">Continuă să explorezi selecția <span aria-hidden="true">↗</span></a></div></section>`;
  attachImageFallbacks();
}

function productAttribute(product, name) {
  const attribute = (product.attributes || []).find((item) => normalizeText(item.name) === normalizeText(name));
  return attribute?.terms || [];
}

function filterProducts(products, filters) {
  const normalizedQuery = normalizeText(filters.query);
  const category = state.categories.find((item) => item.slug === filters.category);
  let result = products.filter((product) => {
    if (category && !product.categories.some((item) => item.id === category.id || item.slug === category.slug)) return false;
    if (filters.brand && !product.brands.some((item) => item.slug === filters.brand)) return false;
    if (filters.sale && !product.onSale) return false;
    const price = Number(product.priceMinor || 0) / 100;
    if (filters.min && price < Number(filters.min)) return false;
    if (filters.max && price > Number(filters.max)) return false;
    if (normalizedQuery) {
      const searchText = normalizeText([
        product.name,
        product.sku,
        ...product.brands.map((item) => item.name),
        ...product.categories.map((item) => item.name),
        ...(product.tags || []).map((item) => item.name),
        ...(product.attributes || []).flatMap((attribute) => [attribute.name, ...(attribute.terms || [])]),
      ].join(" "));
      if (!searchText.includes(normalizedQuery)) return false;
    }
    return true;
  });
  if (filters.sort === "price-asc") result.sort((a, b) => Number(a.priceMinor || 0) - Number(b.priceMinor || 0));
  else if (filters.sort === "price-desc") result.sort((a, b) => Number(b.priceMinor || 0) - Number(a.priceMinor || 0));
  else result = rankProducts(result);
  return result;
}

function pagination(current, total) {
  if (total <= 1) return "";
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const end = Math.min(total, start + 4);
  const buttons = [];
  buttons.push(`<button type="button" data-action="page" data-page="${current - 1}" ${current === 1 ? "disabled" : ""} aria-label="Pagina precedentă">‹</button>`);
  for (let page = start; page <= end; page += 1) buttons.push(`<button type="button" data-action="page" data-page="${page}" class="${page === current ? "active" : ""}" aria-current="${page === current ? "page" : "false"}">${page}</button>`);
  buttons.push(`<button type="button" data-action="page" data-page="${current + 1}" ${current === total ? "disabled" : ""} aria-label="Pagina următoare">›</button>`);
  return `<nav class="pagination" aria-label="Pagini">${buttons.join("")}</nav>`;
}

function renderProduct(slug) {
  const product = state.products.find((item) => item.slug === decodeRoutePart(slug));
  if (!product) return renderNotFound();
  const image = product.images?.[0]?.url || "";
  const related = state.products.filter((item) => item.id !== product.id && product.categories.some((category) => item.categories.some((other) => other.id === category.id))).slice(0, 4);
  const description = product.description || product.shortDescription || "<p>Informațiile detaliate despre acest produs nu sunt disponibile în catalogul exportat.</p>";
  const productFacts = (product.attributes || [])
    .filter((attribute) => attribute?.name && Array.isArray(attribute.terms) && attribute.terms.length)
    .slice(0, 6);
  const productFactsMarkup = productFacts.length
    ? `<dl class="detail-facts">${productFacts.map((attribute) => `<div><dt>${escapeHTML(attribute.name)}</dt><dd>${escapeHTML(attribute.terms.join(", "))}</dd></div>`).join("")}</dl>`
    : "";
  app.innerHTML = `<section class="page-shell"><div class="breadcrumbs" style="padding-top:27px"><a href="#/">Acasă</a><span>/</span><a href="#/shop">Magazin</a><span>/</span><span>${escapeHTML(product.name)}</span></div>
    <article class="product-detail"><div class="detail-image">${image ? `<img src="${escapeHTML(image)}" alt="${escapeHTML(product.images?.[0]?.alt || product.name)}" decoding="async" fetchpriority="high" width="720" height="840">` : '<div class="product-image-placeholder"><svg viewBox="0 0 100 200" aria-hidden="true"><path d="M39 10h22v28c0 12 22 17 22 42v89c0 15-12 25-26 25H43c-14 0-26-10-26-25V80c0-25 22-30 22-42V10Z"/><path d="M28 103h44v42H28z"/></svg><span>Imagine indisponibil&#259;</span></div>'}</div>
      <div class="detail-info"><p class="product-brand">${escapeHTML(primaryBrand(product))}</p><h1>${escapeHTML(product.name)}</h1><div class="detail-rating">${Number(product.rating || 0) > 0 ? `★ ${escapeHTML(product.rating)} · ${formatCount(product.reviewCount)} recenzii` : "Selecție BeiCuStil"}</div>
        <p class="detail-price">${product.onSale && product.regularPriceMinor > product.priceMinor ? `<span class="old-price">${formatPrice(product.regularPriceMinor)}</span>` : ""}${formatPrice(product.priceMinor)}</p>
        <div class="detail-description">${sanitizeHTML(description)}</div>
        <div class="detail-buy"><input class="quantity-input" id="detail-quantity" type="number" min="1" max="99" value="1" aria-label="Cantitate"><button class="button button-dark" type="button" data-action="add" data-id="${escapeHTML(product.id)}" ${!product.inStock || product.purchasable === false ? "disabled" : ""}>${product.inStock && product.purchasable !== false ? "Adaugă în coș" : "Stoc epuizat"}</button><button class="button button-light" type="button" data-action="favorite" data-id="${escapeHTML(product.id)}" aria-pressed="${state.favorites.includes(String(product.id))}" aria-label="${state.favorites.includes(String(product.id)) ? "Elimină din favorite" : "Adaugă la favorite"}">${state.favorites.includes(String(product.id)) ? "♥" : "♡"}</button></div>
        <div class="detail-meta"><span><strong>Disponibilitate:</strong> ${product.inStock ? "În stoc" : "Momentan indisponibil"}</span>${product.sku ? `<span><strong>Cod produs:</strong> ${escapeHTML(product.sku)}</span>` : ""}${product.weight ? `<span><strong>Greutate:</strong> ${escapeHTML(product.weight)}</span>` : ""}<span><strong>Producător:</strong> ${escapeHTML(primaryBrand(product))}</span></div>
        ${productFactsMarkup}<a class="detail-pairing-link" href="#/discover">Găsește o asociere potrivită pentru această sticlă <span aria-hidden="true">↗</span></a>
        <div class="detail-policies"><span>Ambalare cu grijă</span><span>Livrare prin curier</span><a href="#/page/politica-de-retur">Retur extins: 60 zile pentru produse sigilate</a><span>18+ · Consum responsabil</span></div>
        <aside class="product-discovery-tip" id="product-discovery-tip" aria-live="polite" hidden></aside>
      </div>
    </article></section>${related.length ? `<section class="section section-soft"><div class="page-shell product-related"><div class="section-heading"><div><p class="eyebrow">Din aceeași categorie</p><h2>S-ar putea să-ți placă.</h2></div><a class="text-link" href="#/shop">Înapoi la magazin <span aria-hidden="true">↗</span></a></div><div class="product-grid">${related.map(productCard).join("")}</div></div></section>` : ""}`;
  attachImageFallbacks();
  startProductDwell(product);
}

function recordProductInterest(product, kind) {
  const profile = state.discovery && typeof state.discovery === "object" ? state.discovery : { categories: {}, viewed: [], averagePriceMinor: 0 };
  profile.categories ||= {};
  profile.viewed ||= [];
  const weight = { view: 1, dwell: 2, favorite: 3, cart: 5 }[kind] || 1;
  for (const category of product.categories || []) {
    const key = String(category.slug || category.id || "");
    if (key) profile.categories[key] = Math.min(20, Number(profile.categories[key] || 0) + weight);
  }
  if (kind === "view") {
    const previous = profile.viewed[0];
    if (!previous || String(previous.id) !== String(product.id) || Date.now() - Number(previous.at || 0) > 60_000) {
      profile.viewed.unshift({ id: String(product.id), price: Number(product.priceMinor || 0), at: Date.now() });
      profile.viewed = profile.viewed.slice(0, 20);
      profile.averagePriceMinor = Math.round(profile.viewed.reduce((sum, item) => sum + Number(item.price || 0), 0) / profile.viewed.length);
    }
  }
  state.discovery = profile;
  saveStorage(STORAGE_KEYS.discovery, profile);
}

function recommendForInterest(currentProduct) {
  const currentCategories = new Set((currentProduct.categories || []).map((category) => String(category.slug || category.id)));
  const priceTarget = Number(state.discovery.averagePriceMinor || currentProduct.priceMinor || 0);
  const cartIds = new Set(state.cart.map((entry) => String(entry.id)));
  const viewedIds = new Set((state.discovery.viewed || []).slice(0, 3).map((item) => String(item.id)));
  return state.products
    .filter((product) => String(product.id) !== String(currentProduct.id) && product.inStock && product.purchasable !== false && !cartIds.has(String(product.id)))
    .map((product) => {
      const candidateCategories = (product.categories || []).map((category) => String(category.slug || category.id));
      const categoryMatch = candidateCategories.reduce((score, key) => score + (currentCategories.has(key) ? 5 : Number(state.discovery.categories?.[key] || 0) * 0.6), 0);
      const price = Number(product.priceMinor || 0);
      const priceMatch = priceTarget > 0 ? Math.max(0, 3 - Math.abs(price - priceTarget) / priceTarget * 4) : 0;
      const viewedPenalty = viewedIds.has(String(product.id)) ? 3 : 0;
      const quality = Number(product.reviewCount || 0) > 0 ? Math.min(Number(product.rating || 0), 5) * 0.15 : 0;
      return { product, score: categoryMatch + priceMatch + quality - viewedPenalty };
    })
    .sort((a, b) => b.score - a.score || Number(b.product.reviewCount || 0) - Number(a.product.reviewCount || 0))[0]?.product || null;
}

function clearProductDwell() {
  window.clearTimeout(state.productDwellTimer);
  state.productDwellTimer = 0;
  state.productDwellStarted = 0;
  state.productDwellRemaining = 18_000;
  state.productDwellProductId = "";
}

function startProductDwell(product) {
  const id = String(product.id);
  if (state.productDwellProductId === id) return;
  clearProductDwell();
  state.productDwellProductId = id;
  recordProductInterest(product, "view");
  if (document.visibilityState === "visible") scheduleProductDwell(product);
}

function scheduleProductDwell(product) {
  if (state.productDwellTimer || state.productDwellRemaining <= 0) return;
  state.productDwellStarted = Date.now();
  state.productDwellTimer = window.setTimeout(() => {
    state.productDwellTimer = 0;
    state.productDwellRemaining = 0;
    recordProductInterest(product, "dwell");
    const tip = document.querySelector("#product-discovery-tip");
    const recommendation = recommendForInterest(product);
    if (!tip || !recommendation) return;
    tip.innerHTML = `<span class="discovery-tip-mark" aria-hidden="true">\u2726</span><div><p class="eyebrow">O idee pentru gustul t\u0103u</p><h2>Poate \u021bi-ar pl\u0103cea \u0219i ${escapeHTML(recommendation.name)}.</h2><p>Am ales o sticl\u0103 apropiat\u0103 de aceast\u0103 selec\u021bie \u0219i de nivelul de pre\u021b pe care l-ai explorat.</p><a class="text-link" href="#/product/${encodeURIComponent(recommendation.slug)}">Descoper\u0103 recomandarea <span aria-hidden="true">\u2197</span></a><small>Sugestie calculat\u0103 local pe acest dispozitiv, dup\u0103 produse vizualizate \u0219i ad\u0103ugate \u00een co\u0219.</small></div>`;
    tip.hidden = false;
  }, state.productDwellRemaining);
}

function handleProductVisibilityChange() {
  if (!state.productDwellProductId) return;
  if (document.visibilityState === "hidden" && state.productDwellTimer) {
    window.clearTimeout(state.productDwellTimer);
    state.productDwellTimer = 0;
    state.productDwellRemaining = Math.max(0, state.productDwellRemaining - (Date.now() - state.productDwellStarted));
  } else if (document.visibilityState === "visible") {
    const product = state.products.find((item) => String(item.id) === state.productDwellProductId);
    const tip = document.querySelector("#product-discovery-tip");
    if (product && tip?.hidden) scheduleProductDwell(product);
  }
}

function renderCart() {
  const items = state.cart.map((entry) => ({ ...entry, product: state.products.find((product) => product.id === String(entry.id)) })).filter((entry) => entry.product);
  state.cart = items.map(({ id, quantity }) => ({ id, quantity }));
  saveStorage(STORAGE_KEYS.cart, state.cart);
  const subtotal = items.reduce((sum, entry) => sum + Number(entry.product.priceMinor || 0) * entry.quantity, 0);
  const shipping = deliveryCostMinor(subtotal);
  const total = subtotal + shipping;
  app.innerHTML = `<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>Coș</span></div><p class="eyebrow">Selecția ta</p><h1 class="display-title">Coșul de cumpărături.</h1></div></section>
    <section class="page-shell cart-layout"><div>${items.length ? `<div class="cart-list">${items.map((entry) => cartRow(entry)).join("")}</div>` : emptyState("Coșul tău este încă gol.", "Răsfoiește selecția și adaugă produsele care ți-au atras atenția.", "Descoperă produsele", "/shop")}</div>
      ${items.length ? `<aside class="order-summary"><p class="eyebrow">Aproape de povestea ta</p><h2>Sumar comandă</h2>${shippingProgressMarkup(subtotal)}<div class="summary-line"><span>Subtotal (${items.reduce((sum, entry) => sum + entry.quantity, 0)} produse)</span><span>${formatPrice(subtotal)}</span></div><div class="summary-line"><span>Livrare</span><span>${shipping === 0 ? "Gratuită" : formatPrice(shipping)}</span></div><div class="summary-line total"><span>Total estimat</span><span>${formatPrice(total)}</span></div>${cartHasUnavailableItems() ? '<p class="cart-unavailable-note" role="alert">Elimină produsele indisponibile înainte de a continua.</p>' : '<a class="button button-dark" href="#/checkout">Continuă către datele de livrare <span aria-hidden="true">→</span></a>'}<a class="text-link" href="#/shop" style="margin-top:12px">Continuă cumpărăturile <span aria-hidden="true">↗</span></a><p class="page-alert">Versiune locală: plata și comanda nu sunt trimise către un backend.</p></aside>` : ""}</section>`;
  updateCartCount();
  attachImageFallbacks();
}

function cartRow(entry) {
  const product = entry.product;
  const available = product.inStock && product.purchasable !== false;
  return `<article class="cart-row${available ? "" : " is-unavailable"}"><img src="${escapeHTML(product.images?.[0]?.thumbnail || product.images?.[0]?.url || "assets/brand/favicon.svg")}" alt="${escapeHTML(product.name)}" loading="lazy" decoding="async" width="96" height="96"><div><p class="product-brand">${escapeHTML(primaryBrand(product))}</p><h3><a href="#/product/${encodeURIComponent(product.slug)}">${escapeHTML(product.name)}</a></h3>${available ? "" : '<p class="cart-unavailable-note">Momentan indisponibil</p>'}</div><label class="sr-only" for="quantity-${escapeHTML(product.id)}">Cantitate</label><input id="quantity-${escapeHTML(product.id)}" type="number" min="1" max="99" value="${entry.quantity}" data-action="quantity" data-id="${escapeHTML(product.id)}" ${available ? "" : "disabled"}><span class="cart-line-price">${formatPrice(Number(product.priceMinor || 0) * entry.quantity)}</span><button class="remove-item" type="button" data-action="remove" data-id="${escapeHTML(product.id)}" aria-label="Elimină ${escapeHTML(product.name)}">×</button></article>`;
}

function renderCheckout() {
  if (!state.cart.length || cartHasUnavailableItems()) {
    navigate("/cart");
    if (state.cart.length) showToast("Actualizează coșul înainte să continui către checkout.");
    return;
  }
  const subtotal = cartTotal();
  const shipping = deliveryCostMinor(subtotal);
  const total = subtotal + shipping;
  app.innerHTML = `<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><a href="#/cart">Coș</a><span>/</span><span>Finalizare comandă</span></div><p class="eyebrow">Ultimul pas</p><h1 class="display-title">Finalizare comandă.</h1></div></section>
    <section class="page-shell checkout-layout"><form class="checkout-form" id="checkout-form">
      <div class="checkout-section-heading full"><span class="step-index">01</span><div><h2>Date de contact și livrare</h2><p>Completează datele o singură dată. Câmpurile marcate cu * sunt necesare.</p></div></div>
      <div class="form-field"><label for="checkout-name">Nume complet *</label><input id="checkout-name" name="name" autocomplete="name" placeholder="Ex.: Ana Popescu" required></div>
      <div class="form-field"><label for="checkout-email">Email *</label><input id="checkout-email" name="email" type="email" autocomplete="email" inputmode="email" placeholder="ana@exemplu.ro" required></div>
      <div class="form-field"><label for="checkout-phone">Telefon *</label><input id="checkout-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="07xx xxx xxx" required></div>
      <div class="form-field"><label for="checkout-city">Localitate *</label><input id="checkout-city" name="city" autocomplete="address-level2" placeholder="Localitatea" required></div>
      <div class="form-field full"><label for="checkout-address">Adresă de livrare *</label><input id="checkout-address" name="address" autocomplete="street-address" placeholder="Stradă, număr, bloc, apartament" required></div>
      <div class="form-field full"><label for="checkout-notes">Observații (opțional)</label><textarea id="checkout-notes" name="notes"></textarea></div>
      <fieldset class="payment-methods form-field full"><legend>02 · Alege metoda de plată</legend>
        <label class="payment-option"><input type="radio" name="payment" value="card" checked required><span><strong>Card online · NETOPIA în curs de configurare</strong><small>Plata online va deveni disponibilă după configurarea și aprobarea contului comerciantului.</small></span><span class="payment-mark">NETOPIA</span></label>
        <label class="payment-option"><input type="radio" name="payment" value="cash"><span><strong>Numerar la livrare</strong><small>Plătești curierului în lei, la primirea coletului.</small></span><span class="payment-mark">RAMBURS</span></label>
        <label class="payment-option"><input type="radio" name="payment" value="transfer"><span><strong>Transfer bancar</strong><small>Comanda se procesează după confirmarea plății.</small></span><span class="payment-mark">TRANSFER</span></label>
      </fieldset>
      <p class="payment-note form-field full">NETOPIA nu este conectat în acest demo: nu se inițiază plăți. Disponibilitatea Apple Pay și Google Pay trebuie confirmată și activată în contul NETOPIA înainte de lansare.</p>
      <label class="age-checkbox"><input type="checkbox" name="age" required><span>Confirm că am cel puțin 18 ani și voi prezenta actul de identitate dacă este solicitat la livrare.</span></label>
      <label class="age-checkbox"><input type="checkbox" name="terms" required><span>Am citit și accept <a href="#/page/termeni-si-conditii" target="_blank" rel="noopener">Termenii și condițiile</a> și <a href="#/page/politica-de-retur" target="_blank" rel="noopener">Politica de retur</a>.</span></label>
      <button class="button button-dark" type="submit">Simulează comanda · ${formatPrice(total)}</button>
      <p class="demo-note form-field full">Versiune locală: nu introduce date reale. Informațiile nu sunt transmise, iar nicio plată nu este procesată.</p>
    </form><aside class="order-summary"><h2>Rezumatul comenzii</h2>${shippingProgressMarkup(subtotal)}${state.cart.map((entry) => { const product = state.products.find((item) => item.id === String(entry.id)); return product ? `<div class="summary-line summary-product"><span>${escapeHTML(product.name)} × ${entry.quantity}</span><span>${formatPrice(Number(product.priceMinor || 0) * entry.quantity)}</span></div>` : ""; }).join("")}<div class="summary-line"><span>Subtotal</span><span>${formatPrice(subtotal)}</span></div><div class="summary-line"><span>Livrare</span><span>${shipping === 0 ? "Gratuită" : formatPrice(shipping)}</span></div><div class="summary-line total"><span>Total estimat</span><span>${formatPrice(total)}</span></div><a class="policy-shortcut" target="_blank" rel="noopener" href="#/page/plata-livrare">Vezi plata și livrarea</a><a class="policy-shortcut" target="_blank" rel="noopener" href="#/page/politica-de-retur">Vezi condițiile de retur</a></aside></section>`;
}

function renderFavorites() {
  const products = state.favorites.map((id) => state.products.find((product) => product.id === String(id))).filter(Boolean);
  app.innerHTML = `<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>Favorite</span></div><p class="eyebrow">Păstrate pentru mai târziu</p><h1 class="display-title">Lista ta de favorite.</h1></div></section><section class="page-shell favorites-grid">${products.length ? `<div class="product-grid">${products.map(productCard).join("")}</div>` : emptyState("N-ai salvat nimic încă.", "Apasă pe inimioară la orice produs ca să-l găsești aici.", "Explorează magazinul", "/shop")}</section>`;
  attachImageFallbacks();
}

function renderContentPage(slug) {
  const key = decodeRoutePart(slug);
  if (key === "contact") return renderContactPage();
  const record = state.pages.find((item) => item.slug === key);
  if (!record) return renderNotFound();
  if (key === "crame") return renderCramePage(record);
  if (key === "topuri") return renderInspirationPage();
  if (key.startsWith("top-")) return renderRankingPage(record);
  const isPost = record.type === "post";
  const richContent = sanitizeHTML(record.content || "");
  const fallbackText = record.excerpt ? sanitizeHTML(record.excerpt) : "<p>Nu a fost publicat un text pentru această pagină.</p>";
  app.innerHTML = `<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>${escapeHTML(record.title)}</span></div><p class="eyebrow">${isPost ? "Jurnal BeiCuStil" : "BeiCuStil"}</p><h1 class="display-title">${escapeHTML(record.title)}</h1></div></section><section class="page-shell content-page"><div class="page-copy">${richContent || fallbackText}</div><div class="page-alert" style="margin-top:35px">Informațiile și condițiile de pe această pagină provin din exportul public și pot fi depășite. Verifică întotdeauna detaliile comerciale înainte de publicare.</div></section>`;
}

function renderRankingPage(record) {
  const source = new DOMParser().parseFromString(String(record.content || ""), "text/html");
  const items = [...source.querySelectorAll("section.secprodtop")].map((section, index) => {
    const heading = section.querySelector(".titluprodtop h1, .titluprodtop h2, h1, h2");
    const title = heading?.textContent.replace(/^\s*#?\d+\s*/u, "").replace(/\s+/g, " ").trim()
      || stripHTML(record.title);
    const rank = heading?.querySelector(".bignr")?.textContent.replace(/\D/g, "")
      || String(index + 1);
    const image = section.querySelector("img")?.getAttribute("src") || "";
    const description = [...section.querySelectorAll(".descprodtop p, .descprodtop")]
      .map((element) => stripHTML(element.innerHTML))
      .find((text) => text.length > 20) || "";
    const salePrice = section.querySelector(".grf-cf-pret ins")
      || section.querySelector(".grf-cf-pret");
    const priceValue = salePrice?.textContent
      .replace(/\s+/g, "")
      .replace("&nbsp;", "")
      .match(/([0-9]+(?:[,.][0-9]+)?)/)?.[1] || "";
    const priceText = priceValue ? `${priceValue.replace(".", ",")} lei` : "";
    const sourceProduct = state.products.find((product) =>
      normalizeText(product.name).includes(normalizeText(title).slice(0, 18)) ||
      normalizeText(title).includes(normalizeText(product.name).slice(0, 18))
    );
    return { rank, title, image: image || productCardImage(sourceProduct), description, priceText, product: sourceProduct };
  }).filter((item) => item.title);

  app.innerHTML = `<section class="page-intro ranking-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><a href="#/page/topuri">Inspirație</a><span>/</span><span>${escapeHTML(record.title)}</span></div><p class="eyebrow">Selecția BeiCuStil</p><h1 class="display-title">${escapeHTML(record.title)}</h1></div></section>
    <section class="page-shell ranking-page">
      ${items.length ? `<div class="ranking-grid">${items.map((item) => {
        const href = item.product ? `#/product/${encodeURIComponent(item.product.slug)}` : "#/shop";
        return `<article class="ranking-card"><div class="ranking-media">${item.image ? `<img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.title)}" loading="lazy" decoding="async">` : '<span class="ranking-fallback" aria-hidden="true">B</span>'}</div><div class="ranking-content"><div class="ranking-heading"><span class="ranking-number">${escapeHTML(item.rank)}</span><div><p class="eyebrow">Locul ${escapeHTML(item.rank)}</p><h2>${escapeHTML(item.title)}</h2></div></div>${item.description ? `<p class="ranking-description">${escapeHTML(item.description)}</p>` : ""}${item.priceText ? `<p class="ranking-price">${escapeHTML(item.priceText)}</p>` : ""}<a class="button button-dark ranking-button" href="${href}">${item.product ? "Vezi produsul" : "Vezi în magazin"} <span aria-hidden="true">↗</span></a></div></article>`;
      }).join("")}</div>` : `<div class="empty-state"><h2>Selecția este în curs de actualizare.</h2><p>Conținutul complet va reveni în curând.</p><a class="button button-dark" href="#/page/topuri">Înapoi la inspirație</a></div>`}
    </section>`;
  attachImageFallbacks();
}

function renderInspirationPage() {
  const guides = state.pages.filter((page) => page.type === "page" && page.slug.startsWith("top-"));
  const posts = state.pages.filter((page) => page.type === "post" && (page.excerpt || stripHTML(page.content || "").length > 45));
  const entries = [...guides, ...posts].map((page) => {
    const text = stripHTML(page.excerpt || page.content || "").replace(/\s+/g, " ").trim();
    const category = /cognac|armagnac|whisk|spir|distilat/i.test(`${page.slug} ${page.title}`) ? "distilate" : /rose|spumant|prosecco/i.test(`${page.slug} ${page.title}`) ? "rose" : "vinuri";
    const source = new DOMParser().parseFromString(String(page.content || ""), "text/html").querySelector("img")?.getAttribute("src") || "";
    const imageName = source.split("/").pop()?.replace(/-\d+x\d+(?=\.[^.]+$)/, "").toLowerCase().replace(/[^a-z0-9]/g, "") || "";
    const matchingProduct = imageName && state.products.find((product) => (product.images || []).some((image) => image.url.split("/").pop().toLowerCase().replace(/[^a-z0-9]/g, "") === imageName));
    const terms = normalizeText(page.title).split(" ").filter((word) => word.length > 4);
    const relatedProduct = matchingProduct || state.products.find((product) => terms.some((word) => normalizeText(product.name).includes(word)) && product.images?.[0]?.url);
    return { page, text, category, cover: productCardImage(relatedProduct) || source };
  });
  app.innerHTML = `<section class="page-intro inspiration-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acas&#259;</a><span>/</span><span>Inspira&#539;ie</span></div><p class="eyebrow">Idei pentru pahare cu poveste</p><h1 class="display-title">Inspira&#539;ie, pe gustul t&#259;u.</h1><p class="catalogue-description">Selec&#539;ii, soiuri &#537;i repere simple pentru urm&#259;toarea descoperire.</p></div></section>
    <section class="page-shell inspiration-page"><div class="inspiration-toolbar"><label class="inspiration-search" for="inspiration-search"><span class="sr-only">Caut&#259; &#238;n ghiduri</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg><input id="inspiration-search" type="search" placeholder="Caut&#259; un soi, un ghid sau o idee" autocomplete="off"></label><span id="inspiration-count" class="inspiration-count" aria-live="polite">${entries.length} ghiduri &#537;i pove&#537;ti</span></div>
    <nav class="inspiration-filters" aria-label="Filtreaz&#259; ghidurile"><button class="inspiration-filter is-active" type="button" data-action="inspiration-filter" data-filter="all" aria-pressed="true">Toate</button><button class="inspiration-filter" type="button" data-action="inspiration-filter" data-filter="vinuri" aria-pressed="false">Vinuri</button><button class="inspiration-filter" type="button" data-action="inspiration-filter" data-filter="rose" aria-pressed="false">Rose &amp; spumante</button><button class="inspiration-filter" type="button" data-action="inspiration-filter" data-filter="distilate" aria-pressed="false">Distilate</button></nav>
    <div class="inspiration-grid">${entries.map(({ page, text, category, cover }, index) => `<a class="inspiration-card" data-inspiration-card data-inspiration-category="${category}" data-inspiration-search="${escapeHTML(normalizeText(`${page.title} ${text}`))}" href="#/page/${encodeURIComponent(page.slug)}"><span class="inspiration-cover ${cover ? "has-cover" : "cover-fallback"}">${cover ? `<img src="${escapeHTML(cover)}" alt="" loading="lazy" decoding="async">` : `<span aria-hidden="true">${index % 2 ? "✦" : "B"}</span>`}<span class="inspiration-number">${String(index + 1).padStart(2, "0")}</span></span><span class="inspiration-card-body"><span class="eyebrow">${category === "distilate" ? "Distilate" : category === "rose" ? "Rose & spumante" : "Vinuri"}</span><strong>${escapeHTML(page.title)}</strong><span class="inspiration-excerpt">${escapeHTML(text.slice(0, 142))}${text.length > 142 ? "…" : ""}</span><span class="inspiration-read">Descoper&#259; ghidul <i aria-hidden="true">&#8599;</i></span></span></a>`).join("")}</div><p id="inspiration-empty" class="inspiration-empty" hidden>Nu am g&#259;sit ghiduri pentru c&#259;utarea aceasta.</p></section>`;
  attachImageFallbacks();
}

function filterInspiration() {
  const query = normalizeText(document.querySelector("#inspiration-search")?.value || "");
  const selected = document.querySelector(".inspiration-filter.is-active")?.dataset.filter || "all";
  let visible = 0;
  for (const card of document.querySelectorAll("[data-inspiration-card]")) {
    const match = (!query || card.dataset.inspirationSearch.includes(query)) && (selected === "all" || card.dataset.inspirationCategory === selected);
    card.hidden = !match;
    if (match) visible++;
  }
  const count = document.querySelector("#inspiration-count");
  if (count) count.textContent = `${visible} ${visible === 1 ? "rezultat" : "ghiduri și povești"}`;
  const empty = document.querySelector("#inspiration-empty");
  if (empty) empty.hidden = visible > 0;
}

function renderCramePage(record) {
  const source = new DOMParser().parseFromString(String(record.content || ""), "text/html");
  const groups = new Map();
  const seenProducers = new Set();
  let region = "Altele";
  for (const element of source.querySelectorAll(".crame-title, .crame-menu-list")) {
    if (element.matches(".crame-title")) {
      region = element.querySelector("span")?.textContent?.trim() || element.textContent.trim() || "Altele";
      if (!groups.has(region)) groups.set(region, new Map());
      continue;
    }
    if (!groups.has(region)) groups.set(region, new Map());
    for (const link of element.querySelectorAll('a[href*="/producator/"]')) {
      const href = link.getAttribute("href") || "";
      const slug = href.match(/\/producator\/([^/?#]+)/i)?.[1];
      const name = link.textContent.replace(/\s+/g, " ").trim();
      if (slug && name && !seenProducers.has(slug)) {
        groups.get(region).set(slug, name);
        seenProducers.add(slug);
      }
    }
  }
  const normalized = [...groups.entries()].map(([name, producers]) => ({ name, producers: [...producers.entries()].map(([slug, label]) => ({ slug, label })) })).filter((group) => group.producers.length);
  const fallback = !normalized.length ? [{ name: "Toate cramele", producers: state.brands.map(({ slug, name }) => ({ slug, label: name })) }] : normalized;
  const withCovers = fallback.map((group) => ({
    ...group,
    producers: group.producers.map((producer) => {
      const localCover = state.producerImages[producer.slug];
      if (localCover) return { ...producer, cover: `assets/producers/${escapeHTML(localCover)}` };
      const matchingProduct = state.products.find((product) => (
        String(product.slug).includes(String(producer.slug)) ||
        (product.brands || []).some((brand) => String(brand.slug || "").toLowerCase() === String(producer.slug).toLowerCase() ||
          normalizeText(brand.name || "") === normalizeText(producer.label))
      ));
      return { ...producer, cover: productCardImage(matchingProduct) };
    }),
  }));
  const directory = withCovers;
  const total = new Set(directory.flatMap((group) => group.producers.map((producer) => producer.slug))).size;
  app.innerHTML = `<section class="page-intro producer-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acas&#259;</a><span>/</span><span>Crame</span></div><p class="eyebrow">Locuri cu r&#259;d&#259;cini</p><h1 class="display-title">Crame &#537;i produc&#259;tori</h1><p class="producer-lede">Descoper&#259; numele din spatele vinurilor &#537;i mergi direct la selec&#539;ia fiec&#259;rei crame.</p></div></section>
    <section class="page-shell producer-directory" aria-label="Director de crame">
      <div class="producer-tools"><label class="producer-search" for="producer-search"><span class="sr-only">Caut&#259; o cram&#259; sau un produc&#259;tor</span><span aria-hidden="true">&#9906;</span><input id="producer-search" type="search" placeholder="Caut&#259; o cram&#259; sau un produc&#259;tor" autocomplete="off"></label><span class="producer-results" id="producer-results" aria-live="polite">${total} produc&#259;tori</span></div>
      <nav class="producer-regions" aria-label="Filtreaz&#259; dup&#259; regiune"><button class="producer-region is-active" type="button" data-action="producer-region" data-region="all" aria-pressed="true">Toate <span>${total}</span></button>${directory.map((group)=>`<button class="producer-region" type="button" data-action="producer-region" data-region="${escapeHTML(group.name)}" aria-pressed="false">${escapeHTML(group.name)} <span>${group.producers.length}</span></button>`).join("")}</nav>
      <div class="producer-groups">${directory.map((group,index)=>`<section class="producer-group" data-producer-group="${escapeHTML(group.name)}" aria-labelledby="producer-region-${index}"><header><div><p class="eyebrow">${String(index+1).padStart(2,"0")} &#183; ${group.producers.length} produc&#259;tori</p><h2 id="producer-region-${index}">${escapeHTML(group.name)}</h2></div><span class="producer-group-mark" aria-hidden="true">&#10022;</span></header><div class="producer-list">${group.producers.map(({slug,label,cover})=>`<a class="producer-link" data-producer-name="${escapeHTML(normalizeText(label))}" href="#/brand/${encodeURIComponent(slug)}">${cover ? `<span class="producer-cover"><img src="${escapeHTML(cover)}" alt="" loading="lazy" decoding="async"></span>` : `<span class="producer-monogram" aria-hidden="true">${escapeHTML(label.trim().charAt(0).toLocaleUpperCase("ro"))}</span>`}<span>${escapeHTML(label)}</span><i aria-hidden="true">↗</i></a>`).join("")}</div></section>`).join("")}</div>
      <p class="producer-empty" id="producer-empty" hidden>Nu am g&#259;sit crame pentru c&#259;utarea aceasta.</p>
    </section>`;
  attachImageFallbacks();
}

function filterProducerDirectory() {
  const query = normalizeText(document.querySelector("#producer-search")?.value || "");
  const active = document.querySelector(".producer-region.is-active")?.dataset.region || "all";
  let visible = 0;
  for (const group of document.querySelectorAll(".producer-group")) {
    const groupMatches = active === "all" || group.dataset.producerGroup === active;
    let inGroup = 0;
    for (const producer of group.querySelectorAll(".producer-link")) {
      const match = groupMatches && (!query || producer.dataset.producerName.includes(query));
      producer.hidden = !match;
      if (match) inGroup++;
    }
    group.hidden = inGroup === 0;
    visible += inGroup;
  }
  const count = document.querySelector("#producer-results");
  if (count) count.textContent = `${visible.toLocaleString("ro-RO")} produc\u0103tori`;
  const empty = document.querySelector("#producer-empty");
  if (empty) empty.hidden = visible > 0;
}

function renderContactPage() {
  const original = state.pages.find((page) => page.slug === "contact");
  const originalMarkup = original
    ? sanitizeHTML(original.content).replace(/href=(["'])tel:[^"']*\1/i, 'href="tel:+40770341184"')
    : "";
  const hours = state.pages.find((page) => page.slug === "program-de-lucru");
  app.innerHTML = `<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><span>Contact</span></div><p class="eyebrow">Suntem aici să te ajutăm</p><h1 class="display-title">Hai să vorbim.</h1></div></section><section class="page-shell content-page"><div class="contact-layout"><div class="contact-card"><h2>BeiCuStil</h2><div class="page-copy">${originalMarkup || "<p>Pentru întrebări despre produse, comenzi sau retururi, folosește formularul sau contactează-ne direct.</p>"}</div><div class="contact-direct"><a href="tel:+40770341184">+40 770 341 184</a><a href="mailto:contact@beicustil.ro">contact@beicustil.ro</a></div>${hours ? `<a class="text-link" href="#/page/program-de-lucru">Program de lucru <span aria-hidden="true">↗</span></a>` : ""}</div><form class="contact-form" id="contact-form"><p class="eyebrow">Scrie-ne un mesaj</p><div class="form-field"><label for="contact-name">Numele tău *</label><input id="contact-name" name="name" autocomplete="name" required></div><div class="form-field"><label for="contact-email">Email *</label><input id="contact-email" name="email" type="email" autocomplete="email" required></div><div class="form-field"><label for="contact-subject">Subiect</label><input id="contact-subject" name="subject" placeholder="Cum te putem ajuta?"></div><div class="form-field"><label for="contact-message">Mesaj *</label><textarea id="contact-message" name="message" required></textarea></div><button class="button button-dark" type="submit">Deschide emailul</button><p class="demo-note">Mesajul va fi pregătit în aplicația ta de email și va putea fi trimis numai de tine.</p></form></div></section>`;
}

function attachCurrentPolicyLink(slug) {
  const legalPages = ["plata-livrare", "politica-de-retur", "termeni-si-conditii", "politica-de-confidentialitate", "politica-de-cookie"];
  const decodedSlug = decodeRoutePart(slug);
  const notice = legalPages.includes(decodedSlug) ? document.querySelector(".content-page .page-alert") : null;
  if (!notice) return;
  const link = document.createElement("a");
  link.className = "source-policy-link";
  link.href = `https://beicustil.ro/${encodeURIComponent(decodedSlug)}/`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Deschide pagina actuală pe beicustil.ro ↗";
  notice.append(document.createTextNode(" "), link);
}

function renderNotFound() {
  app.innerHTML = `<section class="content-page page-shell"><p class="eyebrow">Pagina nu a fost găsită</p><h1 class="display-title">Hai să căutăm altceva.</h1><p class="page-copy">Pagina solicitată nu este disponibilă în exportul local.</p><a class="button button-dark" href="#/shop">Mergi la magazin</a></section>`;
}

function storyCard(page) {
  const excerpt = stripHTML(page.excerpt || page.content).trim();
  const image = page.content?.match(/<img\b[^>]*\bsrc=["'](https:\/\/beicustil\.ro\/wp-content\/uploads\/[^"']+)["']/i)?.[1] || "";
  const imageMarkup = image
    ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" decoding="async" width="200" height="400">`
    : '<span class="journal-card-fallback" aria-hidden="true">B</span>';
  return `<a class="journal-card" href="#/page/${encodeURIComponent(page.slug)}">
    <span class="journal-card-image">${imageMarkup}</span>
    <span class="journal-card-copy"><span class="eyebrow">${page.type === "post" ? "Jurnal" : "Selecție"} · BeiCuStil</span><h3>${escapeHTML(page.title)}</h3><span class="journal-card-excerpt">${escapeHTML(excerpt.slice(0, 125))}${excerpt.length > 125 ? "…" : ""}</span><span class="journal-card-link">Vezi selecția <i aria-hidden="true">↗</i></span></span>
  </a>`;
}

function emptyState(title, text, label, href) {
  return `<div class="empty-state"><h2>${escapeHTML(title)}</h2><p>${escapeHTML(text)}</p><a class="button button-dark" href="#${href}">${escapeHTML(label)}</a></div>`;
}

function handleClick(event) {
  const actionControl = event.target.closest("[data-action]");
  if (actionControl?.dataset.action === "home-taste") {
    const profile = state.discovery && typeof state.discovery === "object" ? state.discovery : {};
    const preferences = Array.isArray(profile.preferences) ? profile.preferences : [];
    const slug = actionControl.dataset.slug;
    profile.preferences = preferences.includes(slug)
      ? preferences.filter((item) => item !== slug)
      : [...preferences, slug];
    state.discovery = profile;
    saveStorage(STORAGE_KEYS.discovery, profile);
    renderHome({ animateIntro: false, tasteFeedback: "updated" });
    [...app.querySelectorAll('[data-action="home-taste"]')].find((item) => item.dataset.slug === slug)?.focus({ preventScroll: true });
    observePageReveals();
    return;
  }
  if (actionControl?.dataset.action === "clear-taste") {
    state.discovery = { categories: {}, viewed: [], averagePriceMinor: 0, preferences: [] };
    saveStorage(STORAGE_KEYS.discovery, state.discovery);
    renderHome({ animateIntro: false, tasteFeedback: "reset" });
    app.querySelector('[data-action="home-taste"]')?.focus({ preventScroll: true });
    observePageReveals();
    return;
  }
  if (actionControl?.dataset.action === "open-cart") {
    event.preventDefault();
    openCartDrawer();
    return;
  }
  const sourceLink = event.target.closest("a[href]");
  if (sourceLink && !sourceLink.target && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    const localRoute = mapSourceLink(sourceLink.href);
    if (localRoute) {
      event.preventDefault();
      navigate(localRoute);
      return;
    }
  }
  const button = actionControl;
  if (!button || button.disabled) return;
  const { action, id } = button.dataset;
  if (action === "producer-region") {
    document.querySelectorAll(".producer-region").forEach((item) => {
      const selected = item === button;
      item.classList.toggle("is-active", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
    filterProducerDirectory();
    return;
  }
  if (action === "inspiration-filter") {
    document.querySelectorAll(".inspiration-filter").forEach((item) => {
      const selected = item === button;
      item.classList.toggle("is-active", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
    filterInspiration();
    return;
  }
  if (action === "age-exit") { window.location.replace("about:blank"); return; }
  if (action === "close-menu") { closeMobileMenu(); document.querySelector("#mobile-menu-button").focus(); return; }
  if (action === "add") {
    const quantity = button.closest(".detail-buy") ? Number(document.querySelector("#detail-quantity")?.value || 1) : 1;
    addToCart(id, quantity);
  } else if (action === "favorite") toggleFavorite(id);
  else if (action === "close-cart") closeCartDrawer();
  else if (action === "drawer-quantity") {
    const quantity = clampQuantity(Number(button.dataset.quantity) + Number(button.dataset.delta));
    state.cart = state.cart.map((entry) => String(entry.id) === String(id) ? { ...entry, quantity } : entry);
    saveStorage(STORAGE_KEYS.cart, state.cart);
    updateCartCount();
    renderCartDrawer();
  }
  else if (action === "remove") {
    state.cart = state.cart.filter((entry) => String(entry.id) !== String(id));
    saveStorage(STORAGE_KEYS.cart, state.cart);
    if (!document.querySelector("#cart-drawer-backdrop").hidden) {
      updateCartCount();
      renderCartDrawer();
    } else renderCart();
  } else if (action === "page") {
    const { path, query } = routeParts();
    query.set("page", button.dataset.page);
    navigate(`${path}?${query.toString()}`);
  }
}

function handleChange(event) {
  const target = event.target;
  if (target.matches("#pairing-food, #pairing-style")) {
    const params = new URLSearchParams({ food: document.querySelector("#pairing-food").value, style: document.querySelector("#pairing-style").value });
    navigate(`/discover?${params}`);
  } else if (target.matches("#filter-category, #filter-brand, #filter-min, #filter-max, #filter-sale, #filter-sort")) {
    const params = new URLSearchParams();
    const query = document.querySelector("#header-query").value.trim();
    if (query) params.set("q", query);
    const category = document.querySelector("#filter-category").value;
    const brand = document.querySelector("#filter-brand").value;
    const min = document.querySelector("#filter-min").value;
    const max = document.querySelector("#filter-max").value;
    if (category) params.set("category", category);
    if (brand) params.set("brand", brand);
    if (min) params.set("min", min);
    if (max) params.set("max", max);
    if (document.querySelector("#filter-sale").checked) params.set("sale", "1");
    if (document.querySelector("#filter-sort").value !== "popular") params.set("sort", document.querySelector("#filter-sort").value);
    navigate(`/shop${params.size ? `?${params}` : ""}`);
  } else if (target.matches('[data-action="quantity"]')) {
    const quantity = clampQuantity(target.value);
    state.cart = state.cart.map((entry) => String(entry.id) === target.dataset.id ? { ...entry, quantity } : entry);
    saveStorage(STORAGE_KEYS.cart, state.cart);
    renderCart();
  }
}

function handleInput(event) {
  if (event.target.matches("#producer-search")) {
    filterProducerDirectory();
  } else if (event.target.matches("#inspiration-search")) {
    filterInspiration();
  } else if (event.target.matches("#filter-min, #filter-max")) {
    window.clearTimeout(handleInput.timer);
    handleInput.timer = window.setTimeout(() => {
      event.target.dispatchEvent(new Event("change", { bubbles: true }));
    }, 350);
  }
}

function addToCart(id, quantity) {
  const product = state.products.find((item) => item.id === String(id));
  if (!product) {
    showToast("Produsul nu a fost găsit în catalogul local.");
    return;
  }
  if (!product.inStock || product.purchasable === false) {
    showToast("Acest produs nu este disponibil momentan.");
    return;
  }
  const safeQuantity = clampQuantity(quantity);
  const existing = state.cart.find((item) => String(item.id) === String(id));
  if (existing) existing.quantity = Math.min(99, existing.quantity + safeQuantity);
  else state.cart.push({ id: String(id), quantity: safeQuantity });
  recordAnalyticsEvent("cart_add");
  recordProductInterest(product, "cart");
  saveStorage(STORAGE_KEYS.cart, state.cart);
  updateCartCount();
  replayAnimation(document.querySelector("#cart-count"), "is-bumping");
  replayAnimation(document.querySelector("#mobile-cart-count"), "is-bumping");
  openCartDrawer();
}

function toggleFavorite(id) {
  const normalizedId = String(id);
  state.favorites = state.favorites.includes(normalizedId)
    ? state.favorites.filter((item) => item !== normalizedId)
    : [...state.favorites, normalizedId];
  saveStorage(STORAGE_KEYS.favorites, state.favorites);
  const product = state.products.find((item) => String(item.id) === normalizedId);
  if (product && state.favorites.includes(normalizedId)) {
    recordAnalyticsEvent("favorite_add");
    recordProductInterest(product, "favorite");
  }
  const { path } = routeParts();
  if (path === "/favorites") renderFavorites();
  else if (path.startsWith("/product/")) renderProduct(path.slice("/product/".length));
  const isFavorite = state.favorites.includes(normalizedId);
  const favoriteControls = [...app.querySelectorAll('[data-action="favorite"]')].filter((item) => item.dataset.id === normalizedId);
  favoriteControls.forEach((control) => {
    control.classList.toggle("selected", isFavorite);
    control.setAttribute("aria-pressed", String(isFavorite));
    control.setAttribute("aria-label", isFavorite ? "Elimină din favorite" : "Adaugă la favorite");
    if (control.closest(".detail-buy")) control.textContent = isFavorite ? "♥" : "♡";
    replayAnimation(control, "is-popping");
  });
  const favoriteControl = favoriteControls[0];
  if (favoriteControl) favoriteControl.focus({ preventScroll: true });
  else app.focus({ preventScroll: true });
  showToast(isFavorite ? "Produs salvat la favorite." : "Produs eliminat din favorite.");
}

function submitCheckout(event) {
  event.preventDefault();
  if (!state.cart.length || cartHasUnavailableItems()) {
    navigate("/cart");
    showToast("Actualizează coșul înainte să continui către checkout.");
    return;
  }
  const form = event.target;
  if (!form.reportValidity()) return;
  const order = {
    id: `DEMO-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    totalMinor: cartTotal() + deliveryCostMinor(cartTotal()),
    itemCount: state.cart.reduce((sum, item) => sum + item.quantity, 0),
    status: "demo",
  };
  state.orders = [...state.orders, order];
  saveStorage(STORAGE_KEYS.orders, state.orders);
  state.cart = [];
  saveStorage(STORAGE_KEYS.cart, state.cart);
  app.innerHTML = `<section class="content-page page-shell"><p class="eyebrow">Cerere simulată</p><h1 class="display-title">Mulțumim pentru selecție.</h1><div class="content-card" style="margin-top:30px"><p>Referința cererii este <strong>${escapeHTML(order.id)}</strong>.</p><p>Total estimat: <strong>${formatPrice(order.totalMinor)}</strong></p><p>Această versiune nu transmite comenzi și nu procesază plăți. Contactele au fost folosite exclusiv în interfața locală.</p><a class="button button-dark" href="#/shop">Înapoi la magazin</a></div></section>`;
  updateCartCount();
  document.title = "Cerere locală | BeiCuStil";
}

function submitContact(event) {
  event.preventDefault();
  if (!event.target.reportValidity()) return;
  const data = new FormData(event.target);
  const name = String(data.get("name") || "").trim();
  const email = String(data.get("email") || "").trim();
  const subject = String(data.get("subject") || "").trim();
  const message = String(data.get("message") || "").trim();
  const fullSubject = subject || `Mesaj de la ${name}`;
  const body = `Nume: ${name}\nEmail: ${email}\n\n${message}`;
  window.location.href = `mailto:contact@beicustil.ro?subject=${encodeURIComponent(fullSubject)}&body=${encodeURIComponent(body)}`;
  showToast("Se deschide clientul de email pentru trimiterea mesajului.");
}

document.addEventListener("submit", (event) => {
  if (event.target.id === "checkout-form") submitCheckout(event);
  if (event.target.id === "contact-form") submitContact(event);
  if (event.target.id === "category-search-form") {
    event.preventDefault();
    const { path } = routeParts();
    const value = event.target.elements.q.value.trim();
    navigate(`${path}${value ? `?q=${encodeURIComponent(value)}` : ""}`);
  }
});

function mapSourceLink(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname !== "beicustil.ro" && url.hostname !== "www.beicustil.ro") return null;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const match = path.match(/^\/produs\/([^/]+)$/);
  if (match) return `/product/${match[1]}`;
  const category = path.match(/^\/categorie\/(.+)$/);
  if (category) return `/category/${category[1]}`;
  const brand = path.match(/^\/producator\/([^/]+)$/);
  if (brand) return `/brand/${brand[1]}`;
  const tag = path.match(/^\/cuvant-cheie\/([^/]+)$/);
  if (tag) return `/tag/${tag[1]}`;
  if (path === "/magazin") return "/shop";
  if (path === "/") return "/";
  const page = path.match(/^\/([^/]+)$/);
  return page ? `/page/${page[1]}` : null;
}

function applySiteSettings() {
  document.documentElement.style.setProperty("--wine", state.settings.wine || DEFAULT_SITE_SETTINGS.wine);
  document.documentElement.style.setProperty("--wine-dark", adjustHex(state.settings.wine || DEFAULT_SITE_SETTINGS.wine, -22));
  document.documentElement.style.setProperty("--gold", state.settings.gold || DEFAULT_SITE_SETTINGS.gold);
  const announcement = document.querySelector(".announcement");
  if (announcement) announcement.textContent = state.settings.announcement || DEFAULT_SITE_SETTINGS.announcement;
}

function adjustHex(hex, amount) {
  const channels = hex.match(/[\da-f]{2}/gi)?.map((part) => Math.max(0, Math.min(255, parseInt(part, 16) + amount))) || [84, 47, 58];
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function openCartDrawer() {
  closeMobileMenu();
  window.clearTimeout(state.cartDrawerCloseTimer);
  state.cartDrawerCloseTimer = 0;
  const backdrop = document.querySelector("#cart-drawer-backdrop");
  const drawer = backdrop.querySelector(".cart-drawer");
  backdrop.hidden = false;
  document.body.classList.add("overlay-open");
  renderCartDrawer();
  window.cancelAnimationFrame(state.cartDrawerOpenFrame);
  state.cartDrawerOpenFrame = window.requestAnimationFrame(() => {
    state.cartDrawerOpenFrame = 0;
    if (!backdrop.hidden) drawer.classList.add("is-open");
  });
  window.setTimeout(() => backdrop.querySelector("[data-action='close-cart']")?.focus(), 40);
}

function closeCartDrawer(immediate = false, restoreFocus = true) {
  const backdrop = document.querySelector("#cart-drawer-backdrop");
  if (!backdrop || backdrop.hidden) return;
  window.clearTimeout(state.cartDrawerCloseTimer);
  state.cartDrawerCloseTimer = 0;
  window.cancelAnimationFrame(state.cartDrawerOpenFrame);
  state.cartDrawerOpenFrame = 0;
  const drawer = backdrop.querySelector(".cart-drawer");
  drawer.classList.remove("is-open");
  if (!document.querySelector("#mobile-nav").classList.contains("is-open")) document.body.classList.remove("overlay-open");
  if (immediate) backdrop.hidden = true;
  else state.cartDrawerCloseTimer = window.setTimeout(() => {
    state.cartDrawerCloseTimer = 0;
    if (!drawer.classList.contains("is-open")) backdrop.hidden = true;
  }, 240);
  if (restoreFocus) document.querySelector("[data-action='open-cart']")?.focus();
}

function renderCartDrawer() {
  const content = document.querySelector("#cart-drawer-content");
  if (!content) return;
  const entries = state.cart.map((entry) => ({ ...entry, product: state.products.find((item) => String(item.id) === String(entry.id)) })).filter((entry) => entry.product);
  if (!entries.length) {
    content.innerHTML = `<div class="drawer-empty"><span aria-hidden="true">◇</span><h3>Coșul tău e pregătit pentru o poveste.</h3><p>Adaugă o sticlă care ți-a atras atenția și o păstrăm aici.</p><a class="button button-dark" href="#/shop">Descoperă colecția</a></div>`;
    return;
  }
  const subtotal = entries.reduce((sum, entry) => sum + Number(entry.product.priceMinor || 0) * entry.quantity, 0);
  const unavailable = cartHasUnavailableItems();
  content.innerHTML = `<div class="drawer-items">${entries.map(({ id, quantity, product }) => {
    const available = product.inStock && product.purchasable !== false;
    return `<article class="drawer-item${available ? "" : " is-unavailable"}"><img src="${escapeHTML(product.images?.[0]?.thumbnail || product.images?.[0]?.url || "assets/brand/favicon.svg")}" alt="" loading="lazy" decoding="async"><div class="drawer-item-main"><p class="product-brand">${escapeHTML(primaryBrand(product))}</p><h3>${escapeHTML(product.name)}</h3>${available ? "" : '<p class="cart-unavailable-note">Momentan indisponibil</p>'}<strong>${formatPrice(Number(product.priceMinor || 0) * quantity)}</strong><div class="drawer-quantity" aria-label="Cantitate">${available ? `<button type="button" data-action="drawer-quantity" data-id="${escapeHTML(id)}" data-quantity="${quantity}" data-delta="-1" aria-label="Scade cantitatea">−</button><span>${quantity}</span><button type="button" data-action="drawer-quantity" data-id="${escapeHTML(id)}" data-quantity="${quantity}" data-delta="1" aria-label="Mărește cantitatea">+</button>` : ""}<button type="button" class="drawer-remove" data-action="remove" data-id="${escapeHTML(id)}">Elimină</button></div></div></article>`;
  }).join("")}</div><div class="drawer-summary">${shippingProgressMarkup(subtotal)}<div class="summary-line"><span>Subtotal</span><strong>${formatPrice(subtotal)}</strong></div>${unavailable ? '<p class="cart-unavailable-note" role="alert">Elimină produsele indisponibile pentru a continua.</p>' : ""}<a class="button button-dark" href="#/cart">${unavailable ? "Verifică produsele din coș" : "Vezi coșul și continuă"} <span aria-hidden="true">→</span></a><a class="drawer-continue" href="#/shop">Continuă să explorezi</a><small>Checkout-ul acestui demo nu procesează plăți și nu trimite comenzi.</small></div>`;
}

function handleOverlayKeys(event) {
  if (event.key === "Escape") {
    if (!document.querySelector("#cart-drawer-backdrop").hidden) closeCartDrawer();
    else if (document.querySelector("#mobile-nav").classList.contains("is-open")) {
      closeMobileMenu();
      document.querySelector("#mobile-menu-button").focus();
    }
    return;
  }
  if (event.key !== "Tab") return;
  const panel = !document.querySelector("#cart-drawer-backdrop").hidden
    ? document.querySelector(".cart-drawer")
    : document.querySelector("#mobile-nav.is-open");
  if (!panel) return;
  const focusable = [...panel.querySelectorAll("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex='-1'])")];
  if (!focusable.length) return;
  if (event.shiftKey && document.activeElement === focusable[0]) {
    event.preventDefault();
    focusable.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
    event.preventDefault();
    focusable[0].focus();
  }
}

function updateCartCount() {
  const count = state.cart.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  document.querySelector("#cart-count").textContent = String(count);
  document.querySelector(".cart-link").setAttribute("aria-label", `Deschide coșul, ${count} produse`);
  const mobileCount = document.querySelector("#mobile-cart-count");
  if (mobileCount) mobileCount.textContent = `${count} produse`;
  if (!document.querySelector("#cart-drawer-backdrop").hidden) renderCartDrawer();
}

function updateActiveNavigation(path) {
  document.querySelectorAll(".desktop-nav a, .mobile-nav a").forEach((link) => {
    const active = path.startsWith("/shop") ? link.getAttribute("href") === "#/shop" :
      path.startsWith("/category/vinuri") ? link.getAttribute("href") === "#/category/vinuri" :
      path.startsWith("/category/spirits") ? link.getAttribute("href") === "#/category/spirits" :
      path === "/page/crame" ? link.getAttribute("href") === "#/page/crame" :
      path === "/page/topuri" ? link.getAttribute("href") === "#/page/topuri" :
      path === "/favorites" ? link.getAttribute("href") === "#/favorites" :
      path === "/discover" ? link.getAttribute("href") === "#/discover" : false;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function pageTitle(path) {
  if (path === "/") return "Băuturi alese";
  if (path.startsWith("/product/")) return state.products.find((item) => item.slug === path.slice(9))?.name || "Produs";
  if (path.startsWith("/page/")) return path === "/page/topuri" ? "Inspirație" : state.pages.find((item) => item.slug === path.slice(6))?.title || "BeiCuStil";
  if (path.startsWith("/category/")) return state.categories.find((item) => item.slug === path.slice(10))?.name || "Categorie";
  return ({ "/shop": "Magazin", "/cart": "Coș", "/checkout": "Finalizare comandă", "/favorites": "Favorite", "/discover": "Ghid de asocieri" })[path] || "BeiCuStil";
}

function primaryBrand(product) {
  return product.brands?.[0]?.name || product.categories?.[0]?.name || "Selecție BeiCuStil";
}

function formatPrice(minorUnits) {
  const amount = Number(minorUnits);
  if (!Number.isFinite(amount)) return "Preț la cerere";
  return `${new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount / 100)} lei`;
}

function formatCount(value) {
  return new Intl.NumberFormat("ro-RO").format(Number(value) || 0);
}

function cartTotal() {
  return state.cart.reduce((sum, entry) => {
    const product = state.products.find((item) => item.id === String(entry.id));
    return sum + Number(product?.priceMinor || 0) * entry.quantity;
  }, 0);
}

function deliveryCostMinor(subtotalMinor) {
  const thresholdMinor = Number(state.settings.freeShippingFromLei ?? 500) * 100;
  return subtotalMinor >= thresholdMinor ? 0 : 1900;
}

function shippingProgressMarkup(subtotalMinor) {
  const thresholdMinor = Math.max(0, Number(state.settings.freeShippingFromLei ?? 500) * 100);
  const progress = thresholdMinor ? Math.min(100, Math.round(subtotalMinor / thresholdMinor * 100)) : 100;
  const remaining = Math.max(0, thresholdMinor - subtotalMinor);
  const message = remaining ? `Mai adaugă ${formatPrice(remaining)} pentru livrare gratuită.` : "Ai deblocat livrarea gratuită.";
  return `<div class="shipping-progress${remaining ? "" : " is-complete"}" role="status"><div class="shipping-progress-copy"><span>${message}</span><strong>${progress}%</strong></div><div class="shipping-progress-track" role="progressbar" aria-label="Progres până la livrarea gratuită" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}" aria-valuetext="${escapeHTML(message)}"><span style="width:${progress}%"></span></div></div>`;
}

function cartHasUnavailableItems() {
  return state.cart.some((entry) => {
    const product = state.products.find((item) => String(item.id) === String(entry.id));
    return !product || !product.inStock || product.purchasable === false;
  });
}

function clampQuantity(value) {
  const number = Math.floor(Number(value));
  return Math.min(99, Math.max(1, Number.isFinite(number) ? number : 1));
}

function safePageNumber(value) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

function normalizeText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("ro");
}

function decodeRoutePart(value) {
  try { return decodeURIComponent(value); }
  catch { return String(value || ""); }
}

function stripHTML(value) {
  const documentValue = new DOMParser().parseFromString(String(value || ""), "text/html");
  return (documentValue.body.textContent || "").replace(/\s+/g, " ").trim();
}

function sanitizeHTML(value) {
  const parsed = new DOMParser().parseFromString(String(value || ""), "text/html");
  parsed.querySelectorAll("script,style,iframe,object,embed,form,input,button,textarea,select,link,meta").forEach((element) => element.remove());
  parsed.body.querySelectorAll("*").forEach((element) => {
    [...element.attributes].forEach((attribute) => {
      if (attribute.name.toLowerCase().startsWith("on") || attribute.name === "style" || attribute.name === "srcset") element.removeAttribute(attribute.name);
      if (["href", "src", "xlink:href"].includes(attribute.name.toLowerCase())) {
        if (/^\s*javascript:/i.test(attribute.value)) element.removeAttribute(attribute.name);
        else if (!/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(attribute.value)) {
          try { element.setAttribute(attribute.name, new URL(attribute.value, "https://beicustil.ro/").href); } catch { element.removeAttribute(attribute.name); }
        }
      }
    });
    if (element.matches("a")) {
      element.setAttribute("rel", "noopener noreferrer");
      if (element.href && !element.href.startsWith(window.location.origin) && !element.href.startsWith("mailto:") && !element.href.startsWith("tel:")) element.setAttribute("target", "_blank");
    }
    if (element.matches("img")) {
      element.setAttribute("loading", "lazy");
      element.setAttribute("alt", element.getAttribute("alt") || "");
    }
  });
  return parsed.body.innerHTML;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function attachImageFallbacks() {
  document.querySelectorAll("#app img").forEach((image) => {
    if (image.complete && image.naturalWidth === 0) showImageFallback(image);
    image.addEventListener("error", () => {
      showImageFallback(image);
    }, { once: true });
  });
}

function showImageFallback(image) {
  if (image.dataset.fallbackApplied === "true") return;
  image.dataset.fallbackApplied = "true";
  image.src = "assets/brand/image-fallback.svg";
  image.classList.add("image-fallback");
  image.removeAttribute("srcset");
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  toastRegion.append(toast);
  window.setTimeout(() => toast.remove(), 3200);
}

function replayAnimation(element, className) {
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
  element.addEventListener("animationend", () => element.classList.remove(className), { once: true });
}

function renderCategory(slug, query = new URLSearchParams()) {
  const category = state.categories.find((item) => item.slug === decodeRoutePart(slug));
  if (!category) return renderNotFound();
  const products = state.products.filter((product) => product.categories.some((item) => item.id === category.id || item.slug === category.slug));
  renderCataloguePage(category.name, "Explorează după categorie", stripHTML(category.description).slice(0, 280), products, query, "Momentan nu sunt produse în această categorie.", ["vinuri", "spirits"].includes(category.slug));
}

function renderBrand(slug, query = new URLSearchParams()) {
  const normalized = decodeRoutePart(slug);
  const resolvedBrands = resolveBrandRecords(normalized);
  const brandSlugs = new Set(resolvedBrands.map((item) => item.slug));
  const products = state.products.filter((product) => product.brands?.some((item) => brandSlugs.has(item.slug) || item.slug === normalized));
  if (!resolvedBrands.length && !products.length) return renderNotFound();
  const title = resolvedBrands.length === 1 ? resolvedBrands[0].name : products[0]?.brands?.[0]?.name || normalized;
  renderCataloguePage(title, "Producător selectat", "", products, query, "Nu am găsit produse pentru acest producător în exportul local.");
}

function resolveBrandRecords(routeSlug) {
  const compact = (value) => normalizeText(value).replace(/[^a-z0-9]/g, "");
  const routeKey = compact(routeSlug);
  const exact = state.brands.filter((brand) => compact(brand.slug) === routeKey || compact(brand.name) === routeKey);
  if (exact.length) return exact;
  const ignored = new Set(["crama", "casa", "domeniul", "domeniile", "familia", "distileria", "tenuta", "wines"]);
  const tokens = routeSlug.split("-").filter((token) => token.length >= 4 && !ignored.has(token));
  return state.brands.filter((brand) => tokens.some((token) => compact(brand.slug).includes(token) || compact(brand.name).includes(token)));
}

function renderTag(slug, query = new URLSearchParams()) {
  const normalized = decodeRoutePart(slug);
  const products = state.products.filter((product) => product.tags?.some((tag) => tag.slug === normalized));
  if (!products.length) return renderNotFound();
  const title = products[0].tags.find((tag) => tag.slug === normalized)?.name || normalized;
  renderCataloguePage(title, "Etichetă produse", "", products, query, "Nu am găsit produse cu această etichetă.");
}

function renderCataloguePage(title, eyebrow, description, allProducts, query, emptyMessage, showSearch = false) {
  const searchTerm = showSearch ? query.get("q") || "" : "";
  const visibleProducts = showSearch && searchTerm ? filterProducts(allProducts, { query: searchTerm, sort: "popular" }) : allProducts;
  const totalPages = Math.max(1, Math.ceil(visibleProducts.length / PAGE_SIZE));
  const currentPage = Math.min(totalPages, safePageNumber(query.get("page")));
  const products = visibleProducts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  app.innerHTML =
    '<section class="page-intro"><div class="page-shell"><div class="breadcrumbs"><a href="#/">Acasă</a><span>/</span><a href="#/shop">Magazin</a><span>/</span><span>' + escapeHTML(title) + '</span></div>' +
    '<p class="eyebrow">' + escapeHTML(eyebrow) + '</p><h1 class="display-title">' + escapeHTML(title) + '</h1>' +
    (description ? '<p class="catalogue-description">' + escapeHTML(description) + '</p>' : '') +
    (showSearch ? '<form class="category-search" id="category-search-form" role="search"><label class="sr-only" for="category-query">Caut\u0103 \u00een aceast\u0103 categorie</label><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 5 5"></path></svg><input id="category-query" name="q" type="search" value="' + escapeHTML(searchTerm) + '" placeholder="Caut\u0103 \u00een ' + escapeHTML(title) + ' dup\u0103 nume, soi sau produc\u0103tor"><button type="submit">Caut\u0103</button></form>' : '') +
    '</div></section><section class="page-shell category-showcase"><div class="shop-toolbar"><span class="result-count">' +
    formatCount(visibleProducts.length) + ' produse' + (showSearch && searchTerm ? ' g\u0103site' : '') + (visibleProducts.length ? ' \u00b7 pagina ' + currentPage + ' din ' + totalPages : '') +
    '</span></div><div class="product-grid">' +
    (products.length ? products.map(productCard).join('') : '<p class="empty-products">' + escapeHTML(emptyMessage) + '</p>') +
    '</div>' + pagination(currentPage, totalPages) + '</section>';
  attachImageFallbacks();
}
