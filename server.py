"""Local development server for the BeiCuStil catalogue and admin workspace.

This server binds to loopback only. It is not a production commerce backend.
"""

from __future__ import annotations

import copy
import gzip
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import time
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DATABASE = DATA / "store-admin.sqlite3"
PASSWORD_FILE = DATA / "admin-password.txt"
SESSION_COOKIE = "beicustil_admin"
SESSION_LIFETIME = 8 * 60 * 60
PRODUCT_FIELDS = {
    "slug", "name", "sku", "shortDescription", "description", "priceMinor",
    "regularPriceMinor", "salePriceMinor", "currency", "currencySymbol", "onSale",
    "inStock", "purchasable", "stockStatus", "images", "categories", "brands",
    "tags", "attributes", "weight", "archived",
}
DEFAULT_SITE_SETTINGS = {
    "announcement": "Vinuri alese cu grijă · 18+ · Consumă responsabil",
    "heroEyebrow": "O colecție aleasă cu grijă",
    "heroTitle": "Bunul gust\nse împarte.",
    "heroCopy": "Vinuri de poveste, spirtoase de colecție și mici descoperiri pentru întâlniri de ținut minte.",
    "wine": "#6b1d2e",
    "gold": "#c9a96e",
    "freeShippingFromLei": 500,
}
PUBLIC_ROOT_FILES = {"index.html", "admin.html", "styles.css", "admin.css", "app.js", "admin.js"}
PUBLIC_DATA_FILES = {"products.json", "categories.json", "brands.json", "pages.json", "site-index.json"}
SESSIONS: dict[str, dict[str, object]] = {}
LOGIN_FAILURES: dict[str, list[float]] = {}
BASE_PRODUCTS: list[dict[str, object]] = []
BASE_BY_ID: dict[str, dict[str, object]] = {}
ADMIN_PASSWORD = os.environ.get("BEICUSTIL_ADMIN_PASSWORD", "")
if not ADMIN_PASSWORD:
    DATA.mkdir(parents=True, exist_ok=True)
    if PASSWORD_FILE.is_file():
        ADMIN_PASSWORD = PASSWORD_FILE.read_text(encoding="utf-8").strip()
    else:
        ADMIN_PASSWORD = secrets.token_urlsafe(24)
        PASSWORD_FILE.write_text(ADMIN_PASSWORD + "\n", encoding="utf-8")
        try:
            PASSWORD_FILE.chmod(0o600)
        except OSError:
            pass
if not ADMIN_PASSWORD:
    raise RuntimeError("The local admin password is empty. Set BEICUSTIL_ADMIN_PASSWORD or check data/admin-password.txt.")


def open_db() -> sqlite3.Connection:
    connection = sqlite3.connect(DATABASE, timeout=15)
    connection.row_factory = sqlite3.Row
    return connection


def initialize() -> None:
    DATA.mkdir(exist_ok=True)
    with open_db() as connection:
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("""CREATE TABLE IF NOT EXISTS product_overrides (
            product_id TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        )""")
        connection.execute("""CREATE TABLE IF NOT EXISTS site_settings (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        )""")
        connection.execute("""CREATE TABLE IF NOT EXISTS analytics_daily (
            day TEXT NOT NULL,
            event TEXT NOT NULL,
            path TEXT NOT NULL,
            event_count INTEGER NOT NULL DEFAULT 0,
            duration_seconds INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(day, event, path)
        )""")
    global BASE_PRODUCTS, BASE_BY_ID
    with (DATA / "products.json").open(encoding="utf-8") as source:
        products = json.load(source)
    if not isinstance(products, list):
        raise RuntimeError("data/products.json must contain a JSON array")
    BASE_PRODUCTS = [item for item in products if isinstance(item, dict)]
    BASE_BY_ID = {str(item.get("id")): item for item in BASE_PRODUCTS if item.get("id") is not None}


def get_site_settings() -> dict[str, object]:
    with open_db() as connection:
        stored = {row["setting_key"]: json.loads(row["setting_value"]) for row in connection.execute("SELECT setting_key, setting_value FROM site_settings")}
    return {**DEFAULT_SITE_SETTINGS, **stored}


def valid_site_settings(payload: object) -> dict[str, object]:
    if not isinstance(payload, dict):
        raise ValueError("Store settings must be an object.")
    result = get_site_settings()
    for key, maximum in (("announcement", 140), ("heroEyebrow", 90), ("heroTitle", 100), ("heroCopy", 300)):
        if key in payload:
            value = payload[key]
            if not isinstance(value, str) or not value.strip() or len(value.strip()) > maximum:
                raise ValueError(f"{key} must contain 1–{maximum} characters.")
            result[key] = value.strip()
    for key in ("wine", "gold"):
        if key in payload:
            value = str(payload[key]).strip()
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                raise ValueError(f"{key} must be a six-digit hex color.")
            result[key] = value.lower()
    if "freeShippingFromLei" in payload:
        value = payload["freeShippingFromLei"]
        if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 100_000:
            raise ValueError("Free-shipping threshold must be between 0 and 100,000 lei.")
        result["freeShippingFromLei"] = value
    return {key: result[key] for key in DEFAULT_SITE_SETTINGS}


def catalog_summary() -> dict[str, object]:
    products = merged_products(include_archived=True)
    active = [product for product in products if not product.get("archived")]
    available = [product for product in active if product.get("inStock") and product.get("purchasable", True)]
    with open_db() as connection:
        overrides = connection.execute("SELECT COUNT(*) FROM product_overrides").fetchone()[0]
        updated_at = connection.execute("SELECT MAX(updated_at) FROM product_overrides").fetchone()[0]
    categories = json.loads((DATA / "categories.json").read_text(encoding="utf-8"))
    return {
        "total": len(products),
        "active": len(active),
        "archived": len(products) - len(active),
        "available": len(available),
        "outOfStock": len(active) - len(available),
        "onSale": sum(1 for product in active if product.get("onSale")),
        "missingImages": sum(1 for product in active if not product.get("images")),
        "missingDescriptions": sum(1 for product in active if not str(product.get("shortDescription") or product.get("description") or "").strip()),
        "categories": len(categories),
        "localOverrides": overrides,
        "lastLocalChange": updated_at,
    }


def analytics_summary(days: int = 30) -> dict[str, object]:
    days = max(1, min(days, 90))
    with open_db() as connection:
        rows = connection.execute(
            """SELECT path,
                      SUM(CASE WHEN event = 'page_view' THEN event_count ELSE 0 END) AS page_views,
                      SUM(CASE WHEN event = 'product_view' THEN event_count ELSE 0 END) AS product_views,
                      SUM(CASE WHEN event = 'cart_add' THEN event_count ELSE 0 END) AS cart_adds,
                      SUM(CASE WHEN event = 'favorite_add' THEN event_count ELSE 0 END) AS favorite_adds,
                      SUM(CASE WHEN event = 'checkout_start' THEN event_count ELSE 0 END) AS checkout_starts,
                      SUM(CASE WHEN event = 'page_duration' THEN event_count ELSE 0 END) AS timed_views,
                      SUM(CASE WHEN event = 'page_duration' THEN duration_seconds ELSE 0 END) AS duration_seconds
               FROM analytics_daily
               WHERE day >= date('now', ?)
               GROUP BY path""",
            (f"-{days - 1} days",),
        ).fetchall()
    pages = [{
        "path": row["path"],
        "pageViews": row["page_views"] or 0,
        "productViews": row["product_views"] or 0,
        "cartAdds": row["cart_adds"] or 0,
        "favoriteAdds": row["favorite_adds"] or 0,
        "checkoutStarts": row["checkout_starts"] or 0,
        "averageDurationSeconds": round((row["duration_seconds"] or 0) / row["timed_views"]) if row["timed_views"] else 0,
        "durationSeconds": row["duration_seconds"] or 0,
        "timedViews": row["timed_views"] or 0,
    } for row in rows]
    pages.sort(key=lambda item: (-item["pageViews"], item["path"]))
    totals = {
        "pageViews": sum(page["pageViews"] for page in pages),
        "productViews": sum(page["productViews"] for page in pages),
        "cartAdds": sum(page["cartAdds"] for page in pages),
        "favoriteAdds": sum(page["favoriteAdds"] for page in pages),
        "checkoutStarts": sum(page["checkoutStarts"] for page in pages),
        "durationSeconds": sum(page["durationSeconds"] for page in pages),
        "timedViews": sum(page["timedViews"] for page in pages),
    }
    return {
        "days": days,
        "totals": totals,
        "averageDurationSeconds": round(totals["durationSeconds"] / totals["timedViews"]) if totals["timedViews"] else 0,
        "topPages": [page for page in pages if page["pageViews"]][:10],
    }


def valid_product(payload: object, creating: bool = False) -> dict[str, object]:
    if not isinstance(payload, dict):
        raise ValueError("Product data must be an object.")
    result = {key: value for key, value in payload.items() if key in PRODUCT_FIELDS}
    name = str(result.get("name", "")).strip()
    if not name or len(name) > 240:
        raise ValueError("Enter a product name up to 240 characters.")
    result["name"] = name
    if "slug" in result:
        slug = str(result["slug"]).strip()
        if not slug or len(slug) > 240 or any(char.isspace() for char in slug):
            raise ValueError("The product slug must be a non-empty URL-safe value.")
        result["slug"] = slug
    price = result.get("priceMinor")
    if isinstance(price, bool) or not isinstance(price, int) or price < 0 or price > 100_000_000:
        raise ValueError("Enter a valid product price in bani.")
    for key in ("regularPriceMinor", "salePriceMinor"):
        if key in result and result[key] is not None:
            if isinstance(result[key], bool) or not isinstance(result[key], int) or result[key] < 0 or result[key] > 100_000_000:
                raise ValueError("Product prices must be whole bani values.")
    for key in ("shortDescription", "description", "sku", "stockStatus", "weight"):
        if key in result and not isinstance(result[key], str):
            raise ValueError(f"{key} must be text.")
    for key in ("onSale", "inStock", "purchasable"):
        if key in result and not isinstance(result[key], bool):
            raise ValueError(f"{key} must be true or false.")
    if "archived" in result and not isinstance(result["archived"], bool):
        raise ValueError("archived must be true or false.")
    for key in ("images", "categories", "brands", "tags", "attributes"):
        if key in result and not isinstance(result[key], list):
            raise ValueError(f"{key} must be a list.")
    if "images" in result:
        for image in result["images"]:
            if not isinstance(image, dict):
                raise ValueError("Each product image must be an object.")
            for key in ("url", "thumbnail"):
                value = image.get(key, "")
                if not isinstance(value, str):
                    raise ValueError("Image addresses must be text.")
                if not value:
                    continue
                parsed = urlsplit(value)
                if parsed.scheme != "https" or not parsed.hostname:
                    if not value.startswith("/assets/"):
                        raise ValueError("Use a secure https image address or a local /assets/ image.")
    if creating:
        result.setdefault("sku", "")
        result.setdefault("shortDescription", "")
        result.setdefault("description", "")
        result.setdefault("currency", "RON")
        result.setdefault("currencySymbol", "lei")
        result.setdefault("regularPriceMinor", result["priceMinor"])
        result.setdefault("salePriceMinor", None)
        result.setdefault("onSale", False)
        result.setdefault("inStock", True)
        result.setdefault("purchasable", True)
        result.setdefault("stockStatus", "in-stock")
        result.setdefault("images", [])
        result.setdefault("categories", [])
        result.setdefault("brands", [])
        result.setdefault("tags", [])
        result.setdefault("attributes", [])
        result.setdefault("weight", "")
    return result


def merged_products(include_archived: bool = False) -> list[dict[str, object]]:
    with open_db() as connection:
        overrides = {row["product_id"]: json.loads(row["payload"]) for row in connection.execute("SELECT product_id,payload FROM product_overrides")}
    result: list[dict[str, object]] = []
    seen: set[str] = set()
    for base in BASE_PRODUCTS:
        product_id = str(base.get("id", ""))
        updated = {**base, **overrides.get(product_id, {})}
        seen.add(product_id)
        if include_archived or not updated.get("archived"):
            result.append(updated)
    for product_id, override in overrides.items():
        if product_id not in seen and (include_archived or not override.get("archived")):
            result.append(override)
    return result


class StorefrontHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def translate_path(self, path: str) -> str:
        parsed = urlsplit(path)
        if parsed.path in {"", "/"}:
            return str(ROOT / "index.html")
        if parsed.path == "/admin" or parsed.path == "/admin/":
            return str(ROOT / "admin.html")
        resolved = Path(super().translate_path(path)).resolve()
        try:
            relative = resolved.relative_to(ROOT)
        except ValueError:
            return str(ROOT / "__private_file_not_found__")
        if relative.parts and relative.parts[0] == "assets" and resolved.is_file():
            return str(resolved)
        if len(relative.parts) == 1 and relative.name in PUBLIC_ROOT_FILES:
            return str(resolved)
        if len(relative.parts) == 2 and relative.parts[0] == "data" and relative.name in PUBLIC_DATA_FILES:
            return str(resolved)
        # Source, credentials, the SQLite database and arbitrary local files stay private.
        return str(ROOT / "__private_file_not_found__")

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
        if self.path.startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=86400")
        elif self.path.startswith("/data/"):
            self.send_header("Cache-Control", "no-cache")
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        path = self.translate_path(self.path)
        if path.endswith(".json") and "gzip" in self.headers.get("Accept-Encoding", "").casefold():
            file_path = Path(path)
            if file_path.is_file():
                encoded = gzip.compress(file_path.read_bytes(), compresslevel=6)
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Vary", "Accept-Encoding")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                return io.BytesIO(encoded)
        return super().send_head()

    def send_json(self, payload: object, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        compressed = "gzip" in self.headers.get("Accept-Encoding", "").casefold()
        if compressed:
            body = gzip.compress(body, compresslevel=6)
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if compressed:
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self, maximum: int = 2_000_000) -> object:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid request size.") from error
        if length <= 0 or length > maximum:
            raise ValueError(f"Request must contain up to {maximum // 1_000_000} MB of JSON.")
        try:
            return json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ValueError("Request body must be valid JSON.") from error

    def cookie_value(self, key: str) -> str:
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            return cookie[key].value if key in cookie else ""
        except Exception:
            return ""

    def session(self) -> dict[str, object] | None:
        token = self.cookie_value(SESSION_COOKIE)
        record = SESSIONS.get(token)
        expires = record.get("expires") if record else None
        if isinstance(expires, (int, float)) and expires > time.time():
            return record
        if token:
            SESSIONS.pop(token, None)
        return None

    def authorized(self, mutation: bool = False) -> bool:
        record = self.session()
        if record is None:
            self.send_json({"error": "Sign in to manage the store."}, 401)
            return False
        if mutation and not hmac.compare_digest(str(record["csrf"]), self.headers.get("X-CSRF-Token", "")):
            self.send_json({"error": "This session expired. Refresh and sign in again."}, 403)
            return False
        return True

    def same_origin_request(self) -> bool:
        origin = self.headers.get("Origin")
        if not origin:
            return True
        parsed = urlsplit(origin)
        return parsed.scheme in {"http", "https"} and bool(parsed.netloc) and hmac.compare_digest(parsed.netloc.casefold(), self.headers.get("Host", "").casefold())

    def do_GET(self) -> None:
        path = urlsplit(self.path).path
        if path == "/api/catalog/products":
            self.send_json(merged_products())
            return
        if path == "/api/store/settings":
            self.send_json(get_site_settings())
            return
        if path == "/api/admin/session":
            record = self.session()
            self.send_json({"authenticated": record is not None, "csrf": record["csrf"] if record else ""})
            return
        if path == "/api/admin/products":
            if not self.authorized():
                return
            query = parse_qs(urlsplit(self.path).query)
            phrase = query.get("q", [""])[0].strip().casefold()
            category_filter = query.get("category", [""])[0].strip().casefold()
            status_filter = query.get("status", ["all"])[0].strip().casefold()
            if status_filter not in {"all", "available", "out-of-stock", "on-sale", "incomplete", "local", "archived", "active"}:
                self.send_json({"error": "Unknown product status filter."}, 400)
                return
            try:
                page = max(1, int(query.get("page", ["1"])[0]))
            except ValueError:
                page = 1
            products = merged_products(include_archived=True)
            if phrase:
                products = [item for item in products if phrase in " ".join(str(item.get(k, "")) for k in ("name", "sku", "slug")).casefold()]
            if category_filter:
                products = [item for item in products if any(
                    category_filter in " ".join(str(category.get(key, "")) for key in ("id", "slug", "name")).casefold()
                    for category in item.get("categories", []) if isinstance(category, dict)
                )]
            with open_db() as connection:
                local_ids = {row["product_id"] for row in connection.execute("SELECT product_id FROM product_overrides")}
            if status_filter == "available":
                products = [item for item in products if not item.get("archived") and item.get("inStock") and item.get("purchasable", True)]
            elif status_filter == "out-of-stock":
                products = [item for item in products if not item.get("archived") and (not item.get("inStock") or not item.get("purchasable", True))]
            elif status_filter == "on-sale":
                products = [item for item in products if not item.get("archived") and item.get("onSale")]
            elif status_filter == "incomplete":
                products = [item for item in products if not item.get("archived") and (
                    not item.get("images") or not str(item.get("shortDescription") or item.get("description") or "").strip()
                )]
            elif status_filter == "local":
                products = [item for item in products if str(item.get("id")) in local_ids]
            elif status_filter == "archived":
                products = [item for item in products if item.get("archived")]
            elif status_filter == "active":
                products = [item for item in products if not item.get("archived")]
            products.sort(key=lambda item: str(item.get("name", "")).casefold())
            per_page = 30
            total = len(products)
            self.send_json({"items": products[(page - 1) * per_page:page * per_page], "page": page, "perPage": per_page, "total": total, "pages": max(1, (total + per_page - 1) // per_page)})
            return
        if path == "/api/admin/summary":
            if not self.authorized():
                return
            self.send_json(catalog_summary())
            return
        if path == "/api/admin/analytics":
            if not self.authorized():
                return
            query = parse_qs(urlsplit(self.path).query)
            try:
                days = int(query.get("days", ["30"])[0])
            except ValueError:
                self.send_json({"error": "Analytics range must be a whole number of days."}, 400)
                return
            if not 1 <= days <= 90:
                self.send_json({"error": "Analytics range must be between 1 and 90 days."}, 400)
                return
            self.send_json(analytics_summary(days))
            return
        if path == "/api/admin/settings":
            if not self.authorized():
                return
            self.send_json(get_site_settings())
            return
        if path == "/api/admin/export":
            if not self.authorized():
                return
            payload = json.dumps(merged_products(include_archived=True), ensure_ascii=False, indent=2).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="beicustil-products-export.json"')
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = urlsplit(self.path).path
        if path == "/api/analytics":
            if not self.same_origin_request():
                self.send_json({"error": "Analytics events must come from this local site."}, 403)
                return
            allowed_events = {"page_view", "page_duration", "product_view", "cart_add", "favorite_add", "checkout_start"}
            try:
                payload = self.read_json(4096)
                if not isinstance(payload, dict):
                    raise ValueError("Analytics event must be an object.")
                event = payload.get("event")
                route = payload.get("path")
                duration = payload.get("durationSeconds", 0)
                if not isinstance(event, str) or event not in allowed_events:
                    raise ValueError("Unknown analytics event.")
                if not isinstance(route, str) or not re.fullmatch(r"/[A-Za-z0-9_/-]{0,255}", route):
                    raise ValueError("Analytics route is invalid.")
                if isinstance(duration, bool) or not isinstance(duration, int) or not 0 <= duration <= 86_400:
                    raise ValueError("Analytics duration is invalid.")
                if event != "page_duration" and duration != 0:
                    raise ValueError("Only page-duration events may contain a duration.")
                with open_db() as connection:
                    connection.execute(
                        """INSERT INTO analytics_daily(day,event,path,event_count,duration_seconds)
                           VALUES(strftime('%Y-%m-%d','now'),?,?,1,?)
                           ON CONFLICT(day,event,path) DO UPDATE SET
                             event_count=event_count+1,
                             duration_seconds=duration_seconds+excluded.duration_seconds""",
                        (event, route, duration),
                    )
                    connection.execute("DELETE FROM analytics_daily WHERE day < date('now', '-180 days')")
                self.send_json({"recorded": True}, 202)
            except (ValueError, sqlite3.Error) as error:
                self.send_json({"error": str(error)}, 400)
            return
        if path.startswith("/api/admin/") and not self.same_origin_request():
            self.send_json({"error": "Requests must come from this local site."}, 403)
            return
        if path == "/api/admin/login":
            client = self.client_address[0]
            now = time.time()
            failures = [stamp for stamp in LOGIN_FAILURES.get(client, []) if now - stamp < 300]
            LOGIN_FAILURES[client] = failures
            if len(failures) >= 8:
                self.send_json({"error": "Too many attempts. Wait five minutes, then try again."}, 429)
                return
            try:
                payload = self.read_json()
            except ValueError as error:
                self.send_json({"error": str(error)}, 400)
                return
            password = str(payload.get("password", "")) if isinstance(payload, dict) else ""
            if not hmac.compare_digest(password.encode(), ADMIN_PASSWORD.encode()):
                LOGIN_FAILURES[client].append(now)
                self.send_json({"error": "Password not recognized."}, 401)
                return
            LOGIN_FAILURES.pop(client, None)
            token = secrets.token_urlsafe(32)
            csrf = secrets.token_urlsafe(24)
            SESSIONS[token] = {"csrf": csrf, "expires": time.time() + SESSION_LIFETIME}
            self.send_response(200)
            self.send_header("Set-Cookie", f"{SESSION_COOKIE}={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_LIFETIME}")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            body = json.dumps({"authenticated": True, "csrf": csrf}).encode()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path == "/api/admin/logout":
            if not self.authorized(mutation=True):
                return
            SESSIONS.pop(self.cookie_value(SESSION_COOKIE), None)
            body = b'{"loggedOut":true}'
            self.send_response(200)
            self.send_header("Set-Cookie", f"{SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ("/api/admin/products", "/api/admin/import"):
            if not self.authorized(mutation=True):
                return
            try:
                payload = self.read_json(25_000_000 if path.endswith("/import") else 2_000_000)
                items = payload if path.endswith("/import") else [payload]
                if not isinstance(items, list):
                    raise ValueError("Import file must contain a JSON array of products.")
                prepared = []
                current = {str(product.get("id")): product for product in merged_products(include_archived=True)}
                for item in items:
                    if not isinstance(item, dict):
                        raise ValueError("Every imported product must be an object.")
                    product_id = str(item.get("id") or "").strip()
                    creating = not product_id or product_id.startswith("new-")
                    if creating:
                        product_id = "local-" + secrets.token_hex(8)
                    existing = current.get(product_id, {})
                    candidate = {**existing, **item}
                    candidate["id"] = product_id
                    clean = valid_product(candidate, creating=creating)
                    clean["id"] = product_id
                    prepared.append((product_id, clean))
                if len(prepared) > 5000:
                    raise ValueError("Import is limited to 5,000 products per file.")
                with open_db() as connection:
                    connection.executemany("INSERT INTO product_overrides(product_id,payload) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET payload=excluded.payload,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')", [(product_id, json.dumps(product, ensure_ascii=False)) for product_id, product in prepared])
                self.send_json({"saved": len(prepared)})
            except (ValueError, sqlite3.Error) as error:
                self.send_json({"error": str(error)}, 400)
            return
        self.send_json({"error": "Route not found."}, 404)

    def do_PUT(self) -> None:
        path = urlsplit(self.path).path
        if path.startswith("/api/admin/") and not self.same_origin_request():
            self.send_json({"error": "Requests must come from this local site."}, 403)
            return
        if path == "/api/admin/settings":
            if not self.authorized(mutation=True):
                return
            try:
                settings = valid_site_settings(self.read_json())
                with open_db() as connection:
                    connection.executemany(
                        "INSERT INTO site_settings(setting_key,setting_value) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')",
                        [(key, json.dumps(value, ensure_ascii=False)) for key, value in settings.items()],
                    )
                self.send_json(settings)
            except (ValueError, sqlite3.Error) as error:
                self.send_json({"error": str(error)}, 400)
            return
        if not path.startswith("/api/admin/products/"):
            self.send_json({"error": "Route not found."}, 404)
            return
        if not self.authorized(mutation=True):
            return
        product_id = path.rsplit("/", 1)[-1]
        existing = next((product for product in merged_products(include_archived=True) if str(product.get("id")) == product_id), None)
        if existing is None:
            self.send_json({"error": "Product not found."}, 404)
            return
        try:
            payload = self.read_json()
            if not isinstance(payload, dict):
                raise ValueError("Product update must be an object.")
            candidate = {**existing, **payload, "id": product_id}
            clean = valid_product(candidate)
            clean["id"] = product_id
            with open_db() as connection:
                connection.execute("INSERT INTO product_overrides(product_id,payload) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET payload=excluded.payload,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')", (product_id, json.dumps(clean, ensure_ascii=False)))
            self.send_json(clean)
        except (ValueError, sqlite3.Error) as error:
            self.send_json({"error": str(error)}, 400)

    def do_DELETE(self) -> None:
        path = urlsplit(self.path).path
        if path.startswith("/api/admin/") and not self.same_origin_request():
            self.send_json({"error": "Requests must come from this local site."}, 403)
            return
        if not path.startswith("/api/admin/products/"):
            self.send_json({"error": "Route not found."}, 404)
            return
        if not self.authorized(mutation=True):
            return
        product_id = path.rsplit("/", 1)[-1]
        existing = next((product for product in merged_products(include_archived=True) if str(product.get("id")) == product_id), None)
        if existing is None:
            self.send_json({"error": "Product not found."}, 404)
            return
        existing["archived"] = True
        with open_db() as connection:
            connection.execute("INSERT INTO product_overrides(product_id,payload) VALUES(?,?) ON CONFLICT(product_id) DO UPDATE SET payload=excluded.payload,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')", (product_id, json.dumps(existing, ensure_ascii=False)))
        self.send_json({"archived": True})

    def log_message(self, format: str, *args: object) -> None:
        if urlsplit(self.path).path == "/api/analytics":
            return
        print("%s - %s" % (self.address_string(), format % args))


if __name__ == "__main__":
    initialize()
    os.chdir(ROOT)
    address = ("127.0.0.1", 8000)
    class LocalHTTPServer(ThreadingHTTPServer):
        # Avoid two local instances racing to accept requests on the same port.
        allow_reuse_address = False

    try:
        http_server = LocalHTTPServer(address, StorefrontHandler)
    except OSError as error:
        if getattr(error, "winerror", None) == 10048 or error.errno == 10048:
            print(f"BeiCuStil is already running at http://{address[0]}:{address[1]}")
            print("Open the existing storefront or stop its server before starting another copy.")
            raise SystemExit(0)
        raise

    print("\nLocal admin password: " + ADMIN_PASSWORD + f"\nStored in: {PASSWORD_FILE}\n")
    print(f"BeiCuStil local storefront and admin: http://{address[0]}:{address[1]}")
    print("Admin: http://127.0.0.1:8000/admin")
    http_server.serve_forever()
