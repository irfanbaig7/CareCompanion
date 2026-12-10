import json
import os
import re
import subprocess
import sys
from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from typing import Any

MAX_PDF_BYTES = 10 * 1024 * 1024
MAX_PAGES = 30
MAX_TEXT = 120_000
MAX_OBJECTS = 5_000
PARSE_TIMEOUT = 12
_PARSERS = BoundedSemaphore(1)
_REJECTED_NAMES = {
    "/AA",
    "/AcroForm",
    "/AF",
    "/EmbeddedFile",
    "/EmbeddedFiles",
    "/GoToE",
    "/GoToR",
    "/ImportData",
    "/JavaScript",
    "/JS",
    "/Launch",
    "/Movie",
    "/OpenAction",
    "/Rendition",
    "/RichMedia",
    "/Sound",
    "/SubmitForm",
    "/URI",
    "/XFA",
}


class PdfError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def inspect_pdf(data: bytes) -> int:
    return len(_isolated_parse(data, extract=False))


def extract_pdf(data: bytes) -> list[str]:
    """Return text indexed by original PDF page, including pages without text."""
    pages = _isolated_parse(data, extract=True)
    if not any(pages):
        raise PdfError("unreadable_pdf", "This PDF has no readable text. OCR is unavailable.")
    return pages


def _isolated_parse(data: bytes, *, extract: bool) -> list[str]:
    if not data or len(data) > MAX_PDF_BYTES:
        raise PdfError("pdf_size", "The PDF must be between 1 byte and 10 MB.")
    if not re.match(rb"%PDF-(?:1\.[0-7]|2\.0)[\r\n]", data) or not data.rstrip().endswith(b"%%EOF"):
        raise PdfError("invalid_pdf", "Upload a valid PDF file.")
    if not _PARSERS.acquire(blocking=False):
        raise PdfError("pdf_busy", "Another PDF is being checked. Try again shortly.")
    try:
        try:
            result = subprocess.run(
                [
                    sys.executable,
                    "-I",
                    str(Path(__file__).resolve()),
                    "text" if extract else "check",
                ],
                input=data,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=PARSE_TIMEOUT,
                check=True,
                env={
                    key: value
                    for key, value in os.environ.items()
                    if key.upper() in {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL"}
                },
            )
        except subprocess.TimeoutExpired:
            raise PdfError("pdf_timeout", "The PDF took too long to read.") from None
        except (OSError, subprocess.CalledProcessError):
            raise PdfError("invalid_pdf", "The PDF could not be safely read.") from None
        envelope = json.loads(result.stdout)
        if "error" in envelope:
            raise PdfError(envelope["error"], envelope["message"])
        pages: list[str] = envelope["pages"]
        return pages
    finally:
        _PARSERS.release()


def _check_object(value: Any, depth: int = 0) -> None:
    from pypdf.generic import IndirectObject, NameObject

    if depth > 40:
        raise PdfError("invalid_pdf", "The PDF contains deeply nested objects.")
    if isinstance(value, IndirectObject):
        return
    if isinstance(value, NameObject) and value in _REJECTED_NAMES:
        raise PdfError("active_pdf", "PDF scripts, forms, media, and attachments are unsupported.")
    if isinstance(value, dict):
        for key, item in value.items():
            _check_object(key, depth + 1)
            _check_object(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            _check_object(item, depth + 1)


def _read_pdf(data: bytes, *, extract: bool) -> list[str]:
    from pypdf import PdfReader
    from pypdf.generic import IndirectObject

    reader = PdfReader(BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise PdfError("encrypted_pdf", "Encrypted PDFs are unsupported.")
    references = {
        (number, generation)
        for generation, entries in reader.xref.items()
        if generation < 65535
        for number in entries
        if number and not reader.xref_free_entry.get(generation, {}).get(number, False)
    }
    references.update((number, 0) for number in reader.xref_objStm)
    if len(references) > MAX_OBJECTS:
        raise PdfError("invalid_pdf", "The PDF contains too many objects.")
    for number, generation in references:
        _check_object(reader.get_object(IndirectObject(number, generation, reader)))
    page_count = len(reader.pages)
    if not 1 <= page_count <= MAX_PAGES:
        raise PdfError("pdf_pages", f"Upload a PDF with 1 to {MAX_PAGES} pages.")
    if not extract:
        return [""] * page_count
    pages = []
    total = 0
    for page in reader.pages:
        content = page.get_contents()
        if content is not None and len(content.get_data()) > 4 * 1024 * 1024:
            raise PdfError("large_pdf_page", "A PDF page is too large to extract safely.")
        line_text = (page.extract_text() or "").replace("\x00", "").strip()
        total += len(line_text)
        if total > MAX_TEXT:
            raise PdfError("pdf_text_size", "The PDF contains too much text to extract safely.")
        pages.append(line_text)
    return pages


def _main() -> None:
    if sys.platform != "win32":
        import resource

        memory = 256 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
        resource.setrlimit(resource.RLIMIT_CPU, (10, 10))
    data = sys.stdin.buffer.read(MAX_PDF_BYTES + 1)
    try:
        print(json.dumps({"pages": _read_pdf(data, extract=sys.argv[1] == "text")}))
    except PdfError as error:
        print(json.dumps({"error": error.code, "message": str(error)}))
    except Exception:
        print(json.dumps({"error": "invalid_pdf", "message": "The PDF could not be safely read."}))


if __name__ == "__main__":
    _main()
