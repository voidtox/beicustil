#!/usr/bin/env python3
"""Export the publicly available BeiCuStil catalogue and WordPress pages."""

from __future__ import annotations

import argparse
import concurrent.futures
import html
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
BASE = "https://beicustil.ro"
API = f"{BASE}/wp-json"
USER_AGENT = "BeiCuStilLocalDemo/1.0 (public catalogue export)"
NAMESPACES = {
    "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
    "image": "http://www.google.com/schemas/sitemap-image/1.1",
}


def fetch(url: str, attempts: int = 4) -> tuple[bytes, dict[str, str]]:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json, application/xml, text/xml"},
    )
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                return response.read(), {key.lower(): value for key, value in response.headers.items()}
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt + 1 == attempts:
                raise RuntimeError(f"Unable to fetch {url}: {error}") from error
            time.sleep(1.0 + attempt * 1.5)
    raise RuntimeError(f"Unable to fetch {url}")


def get_json(url: str) -> tuple[object, dict[str, str]]:
    body, headers = fetch(url)
    try:
        return json.loads(body), headers
    except json.JSONDecodeError as error:
        raise RuntimeError(f"Invalid JSON returned by {url}") from error


def paged_url(path: str, page: int, per_page: int = 100) -> str:
    separator = "&" if "?" in path else "?"
    return f"{path}{separator}per_page={per_page}&page={page}"


def scrape_products(limit: int | None) -> list[dict[str, object]]:
    endpoint = f"{API}/wc/store/v1/products"
    first, headers = get_json(paged_url(endpoint, 1))
    if not isinstance(first, list):
        raise RuntimeError("The product endpoint did not return a list.")
    total_pages = int(headers.get("x-wp-totalpages", "1"))
    total_products = int(headers.get("x-wp-total", str(len(first))))
    if limit is not None:
        total_pages = min(total_pages, max(1, (limit + 99) // 100))
    print(f"Product catalogue: {total_products:,} products across {total_pages} API pages.")
    page_results: dict[int, list[dict[str, object]]] = {1: first}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
        futures = {
            executor.submit(get_json, paged_url(endpoint, page)): page
            for page in range(2, total_pages + 1)
        }
        for future in concurrent.futures.as_completed(futures):
            page_number = futures[future]
            result, _ = future.result()
            if not isinstance(result, list):
                raise RuntimeError(f"Product page {page_number} did not return a list.")
            page_results[page_number] = result
            if page_number % 10 == 0:
                print(f"  fetched product page {page_number}/{total_pages}")

    products: list[dict[str, object]] = []
    for page_number in range(1, total_pages + 1):
        products.extend(normalize_product(item) for item in page_results[page_number])
    return products[:limit] if limit is not None else products


def normalize_product(item: dict[str, object]) -> dict[str, object]:
    prices = item.get("prices") or {}
    if not isinstance(prices, dict):
        prices = {}
    images = item.get("images") or []
    normalized_images = []
    if isinstance(images, list):
        for image in images:
            if not isinstance(image, dict):
                continue
            normalized_images.append({
                "url": image.get("src") or image.get("thumbnail") or "",
                "thumbnail": image.get("thumbnail") or image.get("src") or "",
                "alt": image.get("alt") or item.get("name") or "",
            })
    attributes = normalize_attributes(item.get("attributes"))
    producer = next((attribute["terms"] for attribute in attributes if normalize_text(attribute["name"]) == "producator"), [])
    brands = [
        {"id": slugify(name), "name": name, "slug": slugify(name)}
        for name in producer
    ]
    return {
        "id": str(item.get("id", "")),
        "slug": item.get("slug") or "",
        "name": html.unescape(str(item.get("name") or "Produs fără nume")),
        "url": item.get("permalink") or "",
        "sku": item.get("sku") or "",
        "shortDescription": item.get("short_description") or "",
        "description": item.get("description") or "",
        "priceMinor": integer_or_none(prices.get("price")),
        "regularPriceMinor": integer_or_none(prices.get("regular_price")),
        "salePriceMinor": integer_or_none(prices.get("sale_price")),
        "currency": prices.get("currency_code") or "RON",
        "currencySymbol": prices.get("currency_symbol") or "lei",
        "onSale": bool(item.get("on_sale")),
        "inStock": bool(item.get("is_in_stock")),
        "purchasable": bool(item.get("is_purchasable")),
        "stockStatus": stock_status(item),
        "rating": item.get("average_rating") or "0",
        "reviewCount": item.get("review_count") or 0,
        "images": normalized_images,
        "categories": normalize_terms(item.get("categories")),
        "brands": brands or normalize_terms(item.get("brands")),
        "tags": normalize_terms(item.get("tags")),
        "attributes": attributes,
        "weight": item.get("formatted_weight") or "",
    }


def integer_or_none(value: object) -> int | None:
    try:
        return int(str(value)) if value is not None and str(value) else None
    except ValueError:
        return None


def stock_status(item: dict[str, object]) -> str:
    if item.get("is_in_stock"):
        return "in-stock"
    availability = item.get("stock_availability")
    if isinstance(availability, dict) and availability.get("text"):
        return str(availability["text"])
    return "out-of-stock"


def normalize_terms(value: object) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []
    return [
        {
            "id": str(term.get("id", "")),
            "name": html.unescape(str(term.get("name", ""))),
            "slug": str(term.get("slug", "")),
        }
        for term in value
        if isinstance(term, dict) and term.get("name")
    ]


def normalize_attributes(value: object) -> list[dict[str, object]]:
    if not isinstance(value, list):
        return []
    output = []
    for attribute in value:
        if not isinstance(attribute, dict):
            continue
        terms = attribute.get("terms") or []
        output.append({
            "name": html.unescape(str(attribute.get("name") or "")),
            "terms": [html.unescape(str(term.get("name"))) for term in terms if isinstance(term, dict) and term.get("name")]
            if isinstance(terms, list) else [],
        })
    return output


def normalize_text(value: object) -> str:
    return unicodedata.normalize("NFD", str(value or "")).encode("ascii", "ignore").decode("ascii").lower()


def slugify(value: object) -> str:
    normalized = normalize_text(value)
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", normalized)).strip("-")


def get_all_pages(path: str, label: str) -> list[dict[str, object]]:
    first, headers = get_json(paged_url(path, 1))
    if not isinstance(first, list):
        raise RuntimeError(f"{label} endpoint did not return a list.")
    total_pages = int(headers.get("x-wp-totalpages", "1"))
    output = list(first)
    for page in range(2, total_pages + 1):
        result, _ = get_json(paged_url(path, page))
        if not isinstance(result, list):
            raise RuntimeError(f"{label} page {page} did not return a list.")
        output.extend(result)
    return output


def normalize_content_record(record: dict[str, object], content_type: str) -> dict[str, object]:
    title = record.get("title") or {}
    content = record.get("content") or {}
    excerpt = record.get("excerpt") or {}
    return {
        "id": str(record.get("id", "")),
        "type": content_type,
        "slug": record.get("slug") or "",
        "title": html.unescape(title.get("rendered", "") if isinstance(title, dict) else str(title)),
        "url": record.get("link") or "",
        "content": content.get("rendered", "") if isinstance(content, dict) else str(content),
        "excerpt": excerpt.get("rendered", "") if isinstance(excerpt, dict) else str(excerpt),
    }


def scrape_content() -> list[dict[str, object]]:
    pages = get_all_pages(f"{API}/wp/v2/pages?_fields=id,slug,title,content,excerpt,link", "Pages")
    posts = get_all_pages(f"{API}/wp/v2/posts?_fields=id,slug,title,content,excerpt,link", "Posts")
    content = [normalize_content_record(item, "page") for item in pages]
    content.extend(normalize_content_record(item, "post") for item in posts)
    print(f"Content pages: {len(pages)} pages and {len(posts)} posts.")
    return content


def scrape_categories() -> list[dict[str, object]]:
    categories = get_all_pages(f"{API}/wc/store/v1/products/categories", "Categories")
    output = []
    for category in categories:
        image = category.get("image") or {}
        output.append({
            "id": str(category.get("id", "")),
            "name": html.unescape(str(category.get("name") or "")),
            "slug": category.get("slug") or "",
            "description": category.get("description") or "",
            "parent": str(category.get("parent") or ""),
            "count": category.get("count") or 0,
            "url": category.get("permalink") or "",
            "image": image.get("src") if isinstance(image, dict) else None,
        })
    return output


def scrape_sitemap() -> dict[str, object]:
    index_root, _ = fetch(f"{BASE}/sitemap_index.xml")
    root = ET.fromstring(index_root)
    map_urls = [
        node.text.strip()
        for node in root.findall(".//sm:sitemap/sm:loc", NAMESPACES)
        if node.text
    ]
    routes: dict[str, dict[str, str]] = {}
    for index, sitemap_url in enumerate(map_urls, start=1):
        raw_xml, _ = fetch(sitemap_url)
        sitemap_root = ET.fromstring(raw_xml)
        for entry in sitemap_root.findall(".//sm:url", NAMESPACES):
            location = entry.find("sm:loc", NAMESPACES)
            if location is None or not location.text:
                continue
            url = location.text.strip()
            if url not in routes:
                lastmod = entry.findtext("sm:lastmod", default="", namespaces=NAMESPACES)
                routes[url] = {
                    "url": url,
                    "type": classify_route(url, sitemap_url),
                    "lastModified": lastmod,
                }
        if index % 5 == 0 or index == len(map_urls):
            print(f"  indexed sitemap {index}/{len(map_urls)}")
    return {
        "source": BASE,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "sitemaps": map_urls,
        "routeCount": len(routes),
        "routes": list(routes.values()),
    }


def classify_route(url: str, sitemap_url: str) -> str:
    if "product-sitemap" in sitemap_url:
        return "product"
    if "product_cat-sitemap" in sitemap_url:
        return "category"
    if "pa_producator-sitemap" in sitemap_url:
        return "brand"
    if "product_tag-sitemap" in sitemap_url:
        return "tag"
    if "post-sitemap" in sitemap_url:
        return "post"
    if "category-sitemap" in sitemap_url:
        return "blog-category"
    if url.rstrip("/") == BASE:
        return "home"
    if "page-sitemap" in sitemap_url:
        return "page"
    return "taxonomy"


def write_json(name: str, value: object) -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    destination = DATA / name
    temporary = destination.with_suffix(destination.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as output:
        json.dump(value, output, ensure_ascii=False, separators=(",", ":"))
        output.write("\n")
    temporary.replace(destination)
    size_mb = destination.stat().st_size / (1024 * 1024)
    print(f"  wrote data/{name} ({size_mb:.1f} MB)")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, help="Only export this many products (for quick tests).")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be a positive integer.")
    try:
        products = scrape_products(args.limit)
        categories = scrape_categories()
        content = scrape_content()
        sitemap = scrape_sitemap()
        brands_by_id: dict[str, dict[str, str]] = {}
        for product in products:
            for brand in product["brands"]:
                brand_id = brand["id"] or re.sub(r"[^a-z0-9-]", "", brand["slug"].lower())
                brands_by_id[brand_id] = {"id": brand_id, "name": brand["name"], "slug": brand["slug"]}
        brands = sorted(brands_by_id.values(), key=lambda item: item["name"].casefold())
        write_json("products.json", products)
        write_json("categories.json", categories)
        write_json("brands.json", brands)
        write_json("pages.json", content)
        write_json("site-index.json", sitemap)
        print(
            f"Export complete: {len(products):,} products, {len(categories)} categories, "
            f"{len(brands)} brands, {len(content)} pages/posts, "
            f"{sitemap['routeCount']:,} sitemap routes."
        )
        return 0
    except (RuntimeError, urllib.error.URLError, ET.ParseError) as error:
        print(f"Export failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
