#!/usr/bin/env python3
"""Import the exported JSON catalogue into Firebase Cloud Firestore."""

from __future__ import annotations

import json
import hashlib
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
COLLECTIONS = {
    "products": "products.json",
    "categories": "categories.json",
    "brands": "brands.json",
    "pages": "pages.json",
    "siteRoutes": "site-index.json",
}


def document_id(record: dict[str, object], fallback: str) -> str:
    value = str(record.get("id") or record.get("slug") or fallback).strip()
    safe = "".join(char if char.isalnum() or char in "-_." else "-" for char in value)
    return safe[:140] or fallback


def main() -> int:
    project_id = os.environ.get("FIREBASE_PROJECT_ID")
    if not project_id:
        print("Set FIREBASE_PROJECT_ID to the destination Firebase project.", file=sys.stderr)
        return 2
    credential_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    if not credential_path or not Path(credential_path).is_file():
        print("Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON file.", file=sys.stderr)
        return 2
    try:
        import firebase_admin
        from firebase_admin import exceptions as firebase_exceptions
        from firebase_admin import credentials, firestore
        from google.api_core.exceptions import GoogleAPICallError
    except ImportError:
        print("Firebase import dependency missing. Install it with: pip install -r requirements.txt", file=sys.stderr)
        return 2

    try:
        firebase_admin.initialize_app(credentials.Certificate(credential_path), {"projectId": project_id})
        db = firestore.client()
        batch = db.batch()
        pending = 0
        written = 0

        def commit_batch() -> None:
            nonlocal batch, pending, written
            if pending:
                batch.commit()
                written += pending
                print(f"  imported {written} documents")
                batch = db.batch()
                pending = 0

        for collection, filename in COLLECTIONS.items():
            path = DATA / filename
            if not path.is_file():
                raise FileNotFoundError(f"Missing {path}. Run scripts/scrape_catalog.py first.")
            with path.open(encoding="utf-8") as source:
                records = json.load(source)
            if collection == "siteRoutes":
                records = records.get("routes", [])
            if not isinstance(records, list):
                raise ValueError(f"{path} must contain a JSON array.")
            for index, record in enumerate(records):
                if not isinstance(record, dict):
                    continue
                if collection == "siteRoutes":
                    route_url = str(record.get("url") or index)
                    record = {**record, "id": hashlib.sha256(route_url.encode("utf-8")).hexdigest()}
                reference = db.collection(collection).document(document_id(record, str(index)))
                batch.set(reference, record)
                pending += 1
                if pending == 450:
                    commit_batch()
        commit_batch()
        print(f"Imported {written:,} Firestore documents into project {project_id}.")
        return 0
    except (firebase_exceptions.FirebaseError, GoogleAPICallError, OSError, ValueError, RuntimeError) as error:
        print(f"Firebase import failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
