#!/usr/bin/env python3
"""Check exported route records against the storefront's shared route templates."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
EXPECTED_TYPES = {"home", "page", "post", "blog-category", "product", "category", "brand", "tag"}


def load_json(name: str) -> object:
    with (DATA / name).open(encoding="utf-8") as source:
        return json.load(source)


def assert_unique_slugs(label: str, records: list[dict[str, object]]) -> None:
    slugs = [str(record.get("slug") or "") for record in records]
    if any(not slug for slug in slugs):
        raise ValueError(f"{label}: at least one record has no slug.")
    duplicates = sorted({slug for slug in slugs if slugs.count(slug) > 1})
    if duplicates:
        raise ValueError(f"{label}: duplicate slugs: {', '.join(duplicates[:8])}")


def source_paths(records: list[dict[str, object]]) -> set[str]:
    return {urlsplit(str(record.get("url") or "")).path for record in records if record.get("url")}


def main() -> int:
    products = load_json("products.json")
    categories = load_json("categories.json")
    brands = load_json("brands.json")
    pages = load_json("pages.json")
    site_index = load_json("site-index.json")
    if not all(isinstance(records, list) for records in (products, categories, brands, pages)):
        raise ValueError("Products, categories, brands, and pages must be JSON arrays.")
    if not isinstance(site_index, dict) or not isinstance(site_index.get("routes"), list):
        raise ValueError("site-index.json must contain a routes array.")
    routes = site_index["routes"]
    route_counts = Counter(str(route.get("type") or "") for route in routes if isinstance(route, dict))
    unknown_types = sorted(set(route_counts) - EXPECTED_TYPES)
    if unknown_types:
        raise ValueError(f"Unknown sitemap route types: {', '.join(unknown_types)}")
    if int(site_index.get("routeCount", -1)) != len(routes):
        raise ValueError("site-index.json routeCount does not match the routes array.")

    for label, records in (("products", products), ("categories", categories), ("brands", brands), ("pages", pages)):
        assert_unique_slugs(label, records)

    sitemap_paths = {route.get("type"): set() for route in routes if isinstance(route, dict)}
    for route in routes:
        if isinstance(route, dict):
            sitemap_paths.setdefault(str(route.get("type") or ""), set()).add(urlsplit(str(route.get("url") or "")).path)

    expected = {
        "product": source_paths(products),
        "category": source_paths(categories),
    }
    for route_type, paths in expected.items():
        missing = paths - sitemap_paths.get(route_type, set())
        if missing:
            raise ValueError(f"{route_type}: {len(missing)} exported routes are missing from the sitemap (example: {sorted(missing)[0]}).")
    all_sitemap_paths = {urlsplit(str(route.get("url") or "")).path for route in routes if isinstance(route, dict)}
    missing_cms = source_paths(pages) - all_sitemap_paths
    if missing_cms:
        raise ValueError(f"CMS: {len(missing_cms)} exported routes are missing from the sitemap (example: {sorted(missing_cms)[0]}).")

    def compact(value: object) -> str:
        import re
        import unicodedata
        folded = unicodedata.normalize("NFD", str(value).lower()).encode("ascii", "ignore").decode("ascii")
        return re.sub(r"[^a-z0-9]", "", folded)

    ignored_brand_words = {"crama", "casa", "domeniul", "domeniile", "familia", "distileria", "tenuta", "wines"}
    unresolved_brands = []
    for path in sitemap_paths.get("brand", set()):
        route_slug = path.strip("/").split("/")[-1]
        route_key = compact(route_slug)
        exact = [brand for brand in brands if compact(brand.get("slug")) == route_key or compact(brand.get("name")) == route_key]
        tokens = [part for part in route_slug.split("-") if len(part) >= 4 and part not in ignored_brand_words]
        alias = [brand for brand in brands if any(token in compact(brand.get("slug")) or token in compact(brand.get("name")) for token in tokens)]
        if not exact and not alias:
            unresolved_brands.append(path)
    if unresolved_brands:
        raise ValueError(f"brand: {len(unresolved_brands)} sitemap routes do not match exported brand data (example: {sorted(unresolved_brands)[0]}).")

    product_tag_slugs = {str(tag.get("slug")) for product in products for tag in (product.get("tags") or []) if isinstance(tag, dict) and tag.get("slug")}
    sitemap_tag_slugs = {path.strip("/").split("/")[-1] for path in sitemap_paths.get("tag", set())}
    if product_tag_slugs != sitemap_tag_slugs:
        raise ValueError(f"tag: route/data mismatch ({len(sitemap_tag_slugs - product_tag_slugs)} routes without products; {len(product_tag_slugs - sitemap_tag_slugs)} product tags without routes).")

    app_source = (ROOT / "app.js").read_text(encoding="utf-8")
    required_templates = (
        'path.startsWith("/product/")', 'path.startsWith("/category/")',
        'path.startsWith("/brand/")', 'function resolveBrandRecords', 'path.startsWith("/tag/")',
        'path.startsWith("/page/")', 'path === "/discover"',
    )
    missing_templates = [template for template in required_templates if template not in app_source]
    if missing_templates:
        raise ValueError("Missing storefront route dispatch: " + ", ".join(missing_templates))

    print(f"Validated {len(routes):,} sitemap records across {len(route_counts)} route types.")
    for route_type in sorted(route_counts):
        print(f"  {route_type:14} {route_counts[route_type]:,}")
    print(f"Validated unique slugs: {len(products):,} products, {len(categories):,} categories, {len(brands):,} brands, {len(pages):,} CMS records.")
    print("Validated product/category/CMS source URLs, brand aliases, and shared storefront route dispatch.")
    print("Note: this is a route-data smoke check, not a visual browser or payment test.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, TypeError, json.JSONDecodeError) as error:
        print(f"Route check failed: {error}", file=sys.stderr)
        raise SystemExit(1)
