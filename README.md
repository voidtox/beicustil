# BeiCuStil storefront demo

A self-coded, responsive Romanian-language storefront built from the public BeiCuStil product catalogue. It does not use or require WordPress, WooCommerce, a theme, a build step, or a frontend dependency.

## Run locally

1. Install Python 3.10 or later.
2. From this folder, run `python server.py` (Windows: `py server.py`).
3. Open [http://127.0.0.1:8000](http://127.0.0.1:8000).

The storefront includes responsive search and filters, category and product pages, favorites, a cart drawer, a pairing guide, and a validated demo checkout. Product photos blend their white source backgrounds into the warm gallery surfaces across cards, product details, guides, cart, and admin thumbnails; the original remote files stay unchanged. Product cards retain full-resolution catalogue images and always-visible add buttons. Category cards use a category-matched bottle image and a separate readable label panel. The hero uses the provided abstract wine-glass artwork against a dark burgundy field. Navigation, dialogs, loading states and legal footer links share a warm burgundy-and-copper visual system with keyboard focus states and reduced-motion support. The crame page is a compact searchable directory grouped by region. Cart, favorites and age confirmation are stored in that browser's local storage. A quiet recommendation appears after a product page has remained visible for 18 seconds; it uses only local category and price interests, does not inspect eye movement, and does not send browsing data to a service. **Checkout does not contact a payment provider, place a real order, or send customer data anywhere.** Product images point to the source site's public image URLs and therefore require an internet connection.

The home page also lets visitors choose one or more favorite categories to tune the featured product selection. Recommendations use those choices plus locally stored product views, favorites, cart contents and price range; visitors can reset the profile from the home page. This personalization stays in that browser and is not sent to a server. Page, product-card and drawer motion is intentionally subtle and respects the device's reduced-motion preference.

The homepage follows the original store's product-first flow in a refreshed burgundy-and-copper style: a branded hero, shopping benefits, image-led categories, an expanded personalized product selection, promotional campaign banners, live discounted products, illustrated top-product guides, and a producer-logo gallery before the footer. Product cards keep bottle imagery contained and clear, while campaign artwork preserves its original wide proportions.

## Local product administration

Open [http://127.0.0.1:8000/admin](http://127.0.0.1:8000/admin) after starting the server; a local-only link also appears in the storefront footer. On first startup, the terminal prints a randomly generated administrator password and saves it in the ignored local file `data/admin-password.txt`; it remains the same after server restarts. You can instead set `BEICUSTIL_ADMIN_PASSWORD` in the environment before launching the server. Keep the local password file private. The admin dashboard intentionally runs only through the local Python server; GitHub Pages is static and does not host its API.

The local dashboard supports searchable product listing, full-catalogue inventory/content statistics, product create/edit/archive/restore, JSON catalogue import/export, and local storefront settings for the announcement, hero copy, accent colors and free-delivery threshold. Settings and product changes are saved in `data/store-admin.sqlite3` as overlays; the original scraped JSON files remain unchanged. The storefront reads the merged catalogue and public settings from the local API. Remove the SQLite file to discard local edits and return to the original export.

This is a **loopback-only development tool**, not a production admin service: the server binds to `127.0.0.1`, uses in-memory sessions, applies a short local login-attempt limit and CSRF/origin checks, and does not provide production-grade identity management, role separation, audit history, media storage, or remote access. Do not expose it to a network or use it for real customer data. A production release still needs a deployed backend, managed authentication and permissions, validated database migrations, transactional orders/inventory, configured email and payment providers, provider-verified payment events, and current legal review. No live order or payment is created by this project.

## Route coverage and official footer marks

See [ROUTE-INVENTORY.md](ROUTE-INVENTORY.md) for the discovered public and admin route templates, source record counts, and outstanding work. The global storefront and admin footers use the official ANPC logo and SAL pictogram downloaded from [anpc.ro](https://www.anpc.ro/sal); the SAL pictogram links to the current platform. The source artwork is PNG because an official SVG could not be verified; the transparent logo is placed on a light card for legibility. Confirm display dimensions and all legal copy against the merchant's current obligations before production publication.

Run `python scripts/check_routes.py` to check the exported route records, unique slugs, sitemap coverage, and shared dynamic route dispatch. This validates route data; it does not replace browser, responsive, checkout, or payment testing.

## Refresh the public-site export

The scraper uses only the site's public XML sitemaps and public WordPress/WooCommerce Store API. It exports:

- `data/products.json` — full product catalogue, descriptions, variants of pricing, stock state, images, categories, brands and attributes.
- `data/categories.json` and `data/brands.json` — catalogue taxonomy.
- `data/pages.json` — public WordPress pages and posts.
- `data/site-index.json` — all discovered sitemap routes (including product, brand and tag routes) and their last-modified timestamps.

Run `python scripts/scrape_catalog.py` to refresh everything. For a quick connection check, use `python scripts/scrape_catalog.py --limit 20`; this still fetches the page and sitemap indexes, but exports only a small product sample. Requests are read-only and retried on transient network failures. The export records the data as it was available at scrape time; it does not continuously sync the live shop.

## Firebase / Firestore

The JSON files are portable source data. To load the catalogue into a Firebase Cloud Firestore project:

1. Create a Firebase project and a service account with Firestore write access. Keep the downloaded credentials outside this folder.
2. Install the optional importer dependency: `python -m pip install -r requirements.txt`.
3. Set `FIREBASE_PROJECT_ID` and `GOOGLE_APPLICATION_CREDENTIALS` in your shell to the project ID and service-account JSON path.
4. Run `python scripts/import_firebase.py`.

The importer writes product, category, brand, page and sitemap-route documents in batches. The included Firestore rules allow public reads of those catalogue collections and deny client writes. Review and adapt the rules, privacy notices, tax, shipping, inventory, and payment integrations before production use. Local browser storage is only a demo database; do not use it to process real customer orders.

## Source

Public content source: [beicustil.ro](https://beicustil.ro/). The data export contains the content and image references the site exposed at scrape time. Confirm you have the right to reuse that content and media before publishing a migrated storefront.
