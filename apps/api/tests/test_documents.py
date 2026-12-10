import os
from datetime import UTC, datetime, timedelta
from io import BytesIO
from uuid import UUID

import httpx
import pytest
from pydantic import SecretStr
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_workspace_integration import ORIGIN, Workspace
from test_workspace_integration import anyio_backend as anyio_backend
from test_workspace_integration import workspace as workspace

from app.core.settings import Settings
from app.modules.auth.errors import AuthError
from app.modules.documents import routes
from app.modules.documents.pdf import PdfError, extract_pdf, inspect_pdf
from app.modules.documents.storage import PrivateStorage
from app.modules.documents.summary import extract_summary
from app.modules.hospital.models import CareAssignment
from app.modules.operations.jobs import HOSPITAL_TIMEZONE
from app.modules.operations.models import ReminderJob


def fictional_pdf(*, text: bool = True, additional_action: bool = False) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=200, height=200)
    if text:
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {
                NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
            }
        )
        stream = DecodedStreamObject()
        stream.set_data(
            b"BT /F1 10 Tf 10 180 Td (Title: Synthetic discharge) Tj "
            b"0 -20 Td (Follow-up date: 2027-01-12) Tj ET"
        )
        page[NameObject("/Contents")] = stream
    if additional_action:
        writer.root_object[NameObject("/AA")] = DictionaryObject()
    buffer = BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


def test_validate_text_pdf_and_extract_explicit_fields() -> None:
    data = fictional_pdf()
    assert inspect_pdf(data) == 1
    draft = extract_summary(extract_pdf(data))
    assert draft.title == "Synthetic discharge"
    assert draft.follow_up_date is not None and draft.follow_up_date.isoformat() == "2027-01-12"
    assert draft.follow_up_at is None
    assert draft.instructions == []
    assert draft.source_pages == [1]


def test_refuse_invalid_and_active_content_report_scans_clearly() -> None:
    with pytest.raises(PdfError, match="valid PDF"):
        inspect_pdf(b"not a PDF")
    with pytest.raises(PdfError, match="scripts"):
        inspect_pdf(fictional_pdf(additional_action=True))
    scanned = fictional_pdf(text=False)
    assert inspect_pdf(scanned) == 1
    with pytest.raises(PdfError, match="no readable text"):
        extract_pdf(scanned)


def test_storage_checks_bucket_privacy_and_uses_authenticated_download(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    paths: list[str] = []
    public = False

    def request_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["apikey"] == "synthetic-test-key"
        paths.append(request.url.path)
        if request.url.path.endswith("/bucket/test-documents"):
            return httpx.Response(200, json={"public": public})
        return httpx.Response(200, content=b"synthetic")

    real_client = httpx.Client

    def fake_client(*, headers: dict[str, str], **_kwargs: object) -> httpx.Client:
        return real_client(
            headers=headers,
            transport=httpx.MockTransport(request_handler),
        )

    config = Settings(_env_file=None).model_copy(
        update={
            "supabase_url": "https://test-project.supabase.co",
            "supabase_bucket": "test-documents",
            "supabase_service_role_key": SecretStr("synthetic-test-key"),
        }
    )
    storage = PrivateStorage(config)
    monkeypatch.setattr(httpx, "Client", fake_client)
    assert storage.get("documents/example.pdf", max_bytes=10) == b"synthetic"
    assert paths == [
        "/storage/v1/bucket/test-documents",
        "/storage/v1/object/authenticated/test-documents/documents/example.pdf",
    ]
    public = True
    with pytest.raises(AuthError, match="must be private"):
        storage.get("documents/example.pdf")


@pytest.mark.integration
@pytest.mark.anyio
@pytest.mark.skipif(os.environ.get("RUN_INTEGRATION") != "1", reason="Requires cloud test database")
async def test_document_upload_review_publish_isolated_visibility(
    workspace: Workspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored: dict[str, bytes] = {}

    class MemoryStorage:
        def __init__(self, _settings: Settings) -> None:
            pass

        def put(self, key: str, data: bytes) -> None:
            stored[key] = data

        def get(self, key: str, max_bytes: int) -> bytes:
            assert len(stored[key]) <= max_bytes
            return stored[key]

    if os.environ.get("RUN_LIVE_SUPABASE") != "1":
        monkeypatch.setattr(routes, "PrivateStorage", MemoryStorage)
    profile = (await workspace.patient.get("patients/me")).json()
    target = UUID(profile["id"])
    staff = (await workspace.staff.get("auth/me")).json()
    doctor = workspace.doctor
    content = fictional_pdf()
    headers = {"Origin": ORIGIN, "X-CSRF-Token": doctor.csrf}

    async def upload(patient_id: UUID) -> str:
        result = await doctor.http.post(
            "/api/v1/documents",
            headers=headers,
            data={"patient_id": str(patient_id), "synthetic_confirmed": "true"},
            files={"file": ("fictional-discharge.pdf", content, "application/pdf")},
        )
        if result.status_code == 404:
            return ""
        assert result.status_code == 201, result.text
        return str(result.json()["id"])

    assert await upload(target) == ""
    with Session(workspace.engine) as db, db.begin():
        db.add(
            CareAssignment(
                patient_id=target,
                doctor_id=UUID(workspace.doctor_id),
                created_by=UUID(staff["id"]),
                active=True,
            )
        )
    document_id = await upload(target)
    url = f"documents/{document_id}"
    assert document_id and (await upload(target)) == document_id
    assert (await workspace.patient.get(url)).status_code == 404
    assert (await workspace.patient.get(f"{url}/download")).status_code == 404
    assert (await workspace.staff.get(url)).status_code == 403
    assert (await doctor.change(f"{url}/publish", {"version": 1})).status_code == 409

    extracted = await doctor.change(f"{url}/extract", {"version": 1})
    assert extracted.status_code == 200, extracted.text
    current = extracted.json()
    assert current["status"] == "review_required" and current["summary"]["review_status"] == "draft"
    assert (await workspace.patient.get(url)).status_code == 404
    follow_up_date = (datetime.now(UTC) + timedelta(days=5)).date()
    review = await doctor.change(
        f"{url}/summary",
        {
            "version": current["version"],
            "title": "Reviewed synthetic document",
            "follow_up_date": follow_up_date.isoformat(),
            "source_pages": [1],
        },
        method="PATCH",
    )
    assert review.status_code == 200, review.text
    assert review.json()["summary"]["review_status"] == "reviewed"
    assert (await doctor.change(f"{url}/publish", {"version": 1})).status_code == 409
    published = await doctor.change(f"{url}/publish", {"version": review.json()["version"]})
    assert published.status_code == 200, published.text
    with Session(workspace.engine) as db:
        reminder = db.scalar(select(ReminderJob).where(ReminderJob.target_id == UUID(document_id)))
        assert reminder and reminder.kind == "follow_up_reminder"
        assert reminder.due_at.astimezone(HOSPITAL_TIMEZONE).date() == follow_up_date
    assert (await workspace.patient.get(url)).json()["status"] == "published"
    download = await workspace.patient.get(f"{url}/download")
    assert download.content == content and "no-store" in download.headers["cache-control"]
    assert (await workspace.other.get(f"{url}/download")).status_code == 404
