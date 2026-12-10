import json
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import PurePath
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.assistant.provider import ProviderError
from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role
from app.modules.policies.embedding import MODEL, embed
from app.modules.policies.models import Policy

MAX_SOURCE = 2_000_000
MAX_CHUNKS = 32
ABSTAIN = "I couldn’t find a published hospital policy that answers that question."
STOP = frozenset(
    "about an and are as at be by can could did do does for from have how hospital if in "
    "into is it may me more my of on or our please policy should so tell than that the "
    "their them this to up was we what when where which while who why will with would you "
    "your".split()
)


@dataclass(frozen=True)
class Chunk:
    page: int
    section: str | None
    text: str


def source_pages(filename: str, content: bytes) -> list[str]:
    if not content or len(content) > MAX_SOURCE:
        raise ValueError("Upload a nonempty policy of up to 2 MB.")
    suffix = PurePath(filename).suffix.lower()
    if suffix == ".pdf":
        from app.modules.documents.pdf import PdfError, extract_pdf

        try:
            return extract_pdf(content)
        except PdfError:
            raise ValueError("The PDF could not be read safely.") from None
    if suffix not in {".txt", ".md"}:
        raise ValueError("Upload a PDF, TXT or Markdown policy.")
    try:
        value = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise ValueError("Text policies must use UTF-8.") from None
    if any(ord(char) < 32 and char not in "\t\r\n" for char in value):
        raise ValueError("Text policies cannot contain binary content.")
    return [value]


def make_chunks(pages: list[str]) -> list[Chunk]:
    chunks: list[Chunk] = []
    for page, content in enumerate(pages, 1):
        sections = re.split(r"(?m)(?=^#{1,6}\s+\S)", content)
        for part in sections:
            heading = re.match(r"^#{1,6}\s+([^\n]+)", part)
            section = heading[1].strip()[:160] if heading else None
            words = part.split()
            start = 0
            while start < len(words):
                end, size = start, 0
                while end < min(len(words), start + 380):
                    added = len(words[end]) + (end > start)
                    if size + added > 2800:
                        break
                    size += added
                    end += 1
                if end == start:
                    raise ValueError("Policy text contains an unusually long word.")
                chunks.append(Chunk(page, section, " ".join(words[start:end])))
                if len(chunks) > MAX_CHUNKS:
                    raise ValueError("This policy is too long to index on the free tier.")
                if end == len(words):
                    break
                start = max(start + 1, end - 60)
    if not chunks:
        raise ValueError("This policy contains no readable text.")
    return chunks


def ingest(engine: Engine, settings: Settings, item_id: UUID, started: datetime) -> None:
    try:
        with Session(engine) as db:
            item = db.get(Policy, item_id)
            if item is None or item.status != "indexing" or item.indexed_at != started:
                return
            pages = source_pages(item.filename, item.source)
        chunks = make_chunks(pages)
        vectors = [embed(settings, chunk.text, "RETRIEVAL_DOCUMENT") for chunk in chunks]
        with Session(engine) as db, db.begin():
            item = db.get(Policy, item_id, with_for_update=True)
            if item is None or item.status != "indexing" or item.indexed_at != started:
                return
            db.execute(text("DELETE FROM document_chunks WHERE policy_id = :id"), {"id": item_id})
            db.execute(
                text("""
                    INSERT INTO document_chunks
                        (id, policy_id, chunk_index, page, section, content, embedding,
                         embedding_model)
                    VALUES (:id, :policy, :position, :page, :section, :content,
                            CAST(:embedding AS vector), :model)"""),
                [
                    {
                        "id": uuid4(),
                        "policy": item_id,
                        "position": index,
                        "page": chunk.page,
                        "section": chunk.section,
                        "content": chunk.text,
                        "embedding": json.dumps(vector),
                        "model": MODEL,
                    }
                    for index, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True))
                ],
            )
            item.chunk_count, item.status, item.error_code = len(chunks), "ready", None
    except Exception as error:
        code = (
            error.code
            if isinstance(error, ProviderError)
            else "unreadable_policy"
            if isinstance(error, ValueError)
            else "indexing_failed"
        )
        with Session(engine) as db, db.begin():
            item = db.get(Policy, item_id, with_for_update=True)
            if item is not None and item.status == "indexing" and item.indexed_at == started:
                item.status, item.error_code = "failed", code


def audience(role: str) -> str:
    return "patient" if role == Role.PATIENT else "staff"


def terms(value: str) -> set[str]:
    words = set(re.findall(r"[a-z0-9]{2,32}", value.lower())) - STOP
    visiting = {"visits", "visitor", "visitors", "visiting"}
    if words & visiting:
        words = (words - visiting) | {"visit"}
    return words


def search(db: Session, settings: Settings, role: str, query: str) -> list[dict[str, Any]]:
    keywords = terms(query)
    if not keywords:
        return []
    available = db.scalar(
        text("""
             SELECT EXISTS (SELECT 1 FROM policies WHERE status='published'
             AND effective_at <= now() AND audience IN ('all', :audience))
             """),
        {"audience": audience(role)},
    )
    if not available:
        return []
    vector = embed(settings, query[:400], "RETRIEVAL_QUERY")
    rows = db.execute(
        text("""
          WITH inputs AS (
            SELECT CAST(:vector AS vector) AS embedding, to_tsquery('english', :terms) AS search
          ), candidates AS (
            SELECT p.id AS policy_id, p.title, p.version, p.effective_at, c.id AS chunk_id,
                   c.page, c.section, c.content,
                   1 - (c.embedding <=> inputs.embedding) AS similarity,
                   ts_rank(c.keywords, inputs.search) AS lexical
            FROM document_chunks c JOIN policies p ON p.id = c.policy_id CROSS JOIN inputs
            WHERE p.status = 'published' AND p.effective_at <= now()
              AND p.audience IN ('all', :audience) AND c.embedding_model = :model
          ), ranked AS (
            SELECT *, row_number() OVER (ORDER BY similarity DESC, chunk_id) AS vector_rank,
                      row_number() OVER (ORDER BY lexical DESC, chunk_id) AS word_rank
            FROM candidates
            WHERE similarity >= :min_evidence OR lexical > 0
          )
          SELECT * FROM ranked ORDER BY
            1.0/(60+vector_rank) +
            CASE WHEN lexical > 0 THEN 1.0/(60+word_rank) ELSE 0 END DESC, chunk_id
          LIMIT 5
          """),
        {
            "vector": json.dumps(vector),
            "terms": " | ".join(sorted(keywords)[:30]),
            "audience": audience(role),
            "model": MODEL,
            "min_evidence": settings.policy_similarity_threshold,
        },
    ).mappings()
    results: list[dict[str, Any]] = []
    for row in rows:
        sentences = re.split(r"(?<=[.!?])\s+", row["content"])
        quote = max(sentences, key=lambda sentence: len(terms(sentence) & keywords))
        if not (terms(quote) & keywords):
            continue
        results.append(
            {
                key: row[key]
                for key in (
                    "policy_id",
                    "chunk_id",
                    "title",
                    "version",
                    "page",
                    "section",
                    "effective_at",
                )
            }
            | {"quote": quote[:640]}
        )
    return results


def evidence_answer(items: list[dict[str, Any]]) -> str:
    if not items:
        return ABSTAIN
    return "\n\n".join(f"“{item['quote']}” [{index}]" for index, item in enumerate(items[:3], 1))


def validate_filename(filename: str) -> None:
    if not re.fullmatch(r"[^/\\:\x00-\x1f]{1,180}\.(?:pdf|txt|md)", filename, re.I):
        raise AuthError(422, "invalid_policy", "Enter a valid PDF, TXT or Markdown filename.")
