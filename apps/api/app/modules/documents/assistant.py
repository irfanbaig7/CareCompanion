from typing import Any

from sqlalchemy.orm import Session

from app.modules.auth.models import User
from app.modules.documents.service import published_sources


def published_documents(db: Session, user: User) -> list[dict[str, Any]]:
    results = []
    for document in published_sources(db, user, limit=5):
        summary = document["summary"]
        if not summary or summary["review_status"] != "published":
            continue
        paragraphs = [summary["plain_language"] or "", *summary["instructions"]]
        results.append(
            {
                "id": str(document["id"]),
                "title": summary["title"] or "Reviewed discharge document",
                "page": summary["source_pages"][0] if summary["source_pages"] else None,
                "summary": "\n".join(line for line in paragraphs if line)[:1800],
            }
        )
    return results
