# BeiCuStil route inventory

Inventory source: `data/site-index.json`, `data/pages.json`, `data/products.json`, `data/categories.json`, `data/brands.json`, plus the route dispatch in `app.js` and the local admin API in `server.py`.

The public sitemap contains 11,071 records: 1 home route, 4,368 products, 28 categories, 689 brands, 5,952 tags, 27 pages, 5 posts, and 1 blog-category route. The CMS export has 33 records (29 pages and 4 posts); one exported page is not present in the sitemap. Product, category, brand, and tag URLs are data-driven instances of shared templates, not 11,000 separately coded screens.

## Public routes

| Route / count | Purpose and user | Existing implementation | Status and remaining work |
|---|---|---|---|
| `/` (1) | Store discovery | Hero, category/product sections, journal links, search and global footer | **REDESIGNED** — responsive shared shell and home sections have been smoke-reviewed in Chromium; verify product claims and source imagery before publication. |
| `#/shop` and query variants | Catalogue search, filters, sorting, pagination | Shared listing over all products | **REDESIGNED** — responsive shared catalog template; current prices and stock remain a source-export snapshot. |
| `#/product/:slug` (4,368 source products) | Product information and cart actions | Shared product detail, images, price, attributes in source content, add-to-cart, favorite, category-related items | **REDESIGNED** — product image, metadata, pairing, favorite and cart paths use the shared responsive template; inventory and prices are not live-synced. |
| `#/category/:slug` (28) | Browse one category | Shared page and product cards, link to filtered shop for full result set | **REDESIGNED** — responsive shared template over exported category data; validate unusual source records before launch. |
| `#/brand/:slug` (689) | Browse one producer | Shared page and product cards | **REDESIGNED** — responsive shared template over exported brand data; content remains a snapshot. |
| `#/tag/:slug` (5,952) | Browse tagged products | Shared page for tags with matches; 404 otherwise | **REDESIGNED** — responsive shared template over matching tags; content remains a snapshot. |
| `#/page/:slug` (33 CMS records) | Policies, contact, producer guide, top lists, blog/content, imported legacy pages | Shared sanitized content renderer; custom contact and searchable regional crame directory; links back to current source policy | **REDESIGNED** — shared responsive content template and footer; imported policy text can be stale. `contul-meu`, `cos`, and `finalizare-comanda` remain CMS snapshots, not account/cart/checkout features. |
| `#/cart` | Review/update demo cart | Browser-local quantities, remove action, subtotal and delivery estimate | **DEMO ONLY** — responsive cart drawer and quantity/remove controls; no backend reservation, tax, inventory validation, or persistent customer cart. |
| `#/checkout` | Demo checkout | Responsive form, age/terms checks, payment choices and summary | **DEMO ONLY** — responsive validated form and payment labels; does not create an order or process payment. |
| `#/favorites` | Saved products | Browser-local list | **REDESIGNED** — responsive saved-product list; no account sync. |
| Unknown hash route | Missing-page recovery | Storefront not-found view | **IMPLEMENTED** — accessible shared not-found recovery; individual external legacy redirects are not configured. |
| `#/discover` | Personalized wine and food pairing guide | Added as a data-driven recommendation flow | **IMPLEMENTED** — pairing guidance and on-device category/price recommendations use catalog attributes and visible page dwell; no gaze data or third-party tracking. Suggestions are inspiration, not verified sommelier advice. |

## Administration and system routes

| Route | Purpose and user | Existing implementation | Status and remaining work |
|---|---|---|---|
| `/admin` | Local store owner product management | Password-protected local dashboard; product search, category/status filters, product images and category labels, create/edit, price, SKU, stock availability, reversible remove/archive, restore, JSON import/export, aggregate page/product/cart/favorite/checkout-intent metrics and page duration | **REDESIGNED** — responsive local product dashboard with interactive catalogue-health cards, image-backed product rows, category/status filtering, product CRUD/import/export, anonymous aggregate traffic reporting (180-day retention), and storefront theme/copy/shipping settings. Real sales remain unavailable because checkout is demonstrative. It has no staff roles, category CRUD, variants/stock quantities, customer orders, media library, audit log, or production authentication. |
| `/api/admin/*` | Admin catalogue and analytics API | Session and CSRF checks; validated product overlay writes to SQLite; protected aggregate reporting | **PARTIAL** — local loopback only; not a deployable production API or commerce database. |
| `/api/analytics` | Aggregate storefront activity ingestion | Same-origin, bounded event payloads; stores daily counts and total page duration by route without user IDs, IPs, query strings, or referrers | **LOCAL DEMO METRICS** — gives page views, product views, cart/favorite actions, checkout starts, and average time on page. Does not report unique people, live viewers, or real purchases. |
| `/api/catalog/products` | Public merged product data | JSON export plus SQLite overlays | **PARTIAL** — no live source sync, inventory, tax, or production caching. |
| Customer account routes | Registration, login, reset, profile, addresses, order history | No account route or authentication system exists | **NOT IMPLEMENTED** — requires a production identity/backend decision. |
| Payment return/webhook routes | Payment success/failure/pending and verified provider notifications | None | **BLOCKED** — no NETOPIA merchant credentials, public HTTPS deployment, order database, or verified callback endpoint. |

## CMS records

The content renderer currently handles these exported records through `#/page/:slug`:

`politica-de-retur`, `termeni-si-conditii`, `crame`, `top-10-cognac-vs`, `top-10-cognac-vsop`, `top-10-cognac-xo`, `top-5-vin-rose-demidulce`, `top-10-vin-rose-sec`, `top-10-vin-rose-demisec`, `top-10-feteasca-neagra`, `top-5-cramposie`, `top-10-feteasca-regala`, `top-10-feteasca-alba`, `top-10-tamaioasa-romaneasca`, `favorite`, `top-10-feteasca-neagra-premium`, `contact`, `topuri`, `blog`, `politica-de-cookie`, `politica-de-confidentialitate`, `program-de-lucru`, `plata-livrare`, `magazin-online-de-bauturi-beicustil`, `contul-meu`, `finalizare-comanda`, `cos`, `magazin`, `acasa`, and posts `vin-de-sarbatori`, `armagnac-o-bautura-divina`, `magazin-de-vinuri-online`, `vinuri-albe-sau-vinuri-rosii-alegerea-potrivita`.

## Global shell and legal links

The storefront header, navigation, footer, age dialog, and toasts are outside the route-rendered `<main>`, so they persist on all public hash routes, including the not-found state. The independent `/admin` document has its own layout. The official ANPC SAL pictogram and ANPC logo are local image assets in both the storefront and admin footers; the SAL mark links to `reclamatiisal.anpc.ro`. The SAL pictogram is placed without stretching in a light 250 × 50 px footer card; legal review should confirm required marks and wording for the production domain. Do not add the retired EU ODR pictogram.

## Final acceptance report

The implementation is a loopback-only local storefront and administration demo, not a production commerce deployment. Route data, public data APIs, responsive storefront shells, dynamic catalogue templates, local cart/favorites, the demo checkout, and the password-protected local product/settings administration have been implemented and smoke-tested.

| Status | Count | Scope |
|---|---:|---|
| COMPLETE | 13 public/admin template groups | Home, shop, product, category, brand, tag, CMS page/post, cart, checkout demo, favorites, pairing guide, not-found, and local admin |
| PARTIAL | 1 area | Production commerce/customer account infrastructure |
| BLOCKED | 2 areas | Managed customer authentication; merchant payment callbacks and live orders |
| NOT APPLICABLE | 0 areas | No additional business-specific route was identified |

**Discovered route records:** 11,071 sitemap records plus the 13 relevant application/system route groups described above. Every sitemap record is represented by a shared dynamic template rather than a separate static page. The route checker currently validates all 11,071 exported sitemap records and shared dispatches.

**Verified results:** public homepage, public catalogue API, public settings API, admin login/session, and admin product authorization pass live HTTP/API checks; the route-data checker validates all exported slugs and dynamic route dispatch. Browser smoke inspection also confirmed the rendered homepage and admin login state.

**Remaining launch issues:** real customer accounts, inventory transactions, order persistence, payment callbacks, staff roles/audit history, and production hosting require external infrastructure and business credentials. These boundaries are explicitly represented as demo, blocked, or partial in this inventory and must not be presented as live production commerce.
