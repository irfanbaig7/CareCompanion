import re
from datetime import date, datetime
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator

Instruction = Annotated[str, StringConstraints(min_length=1, max_length=1200)]
PageNumber = Annotated[int, Field(ge=1, le=30)]
LABELS = {
    "title": "title",
    "document title": "title",
    "discharge date": "discharge_date",
    "follow-up date": "follow_up_date",
    "follow up date": "follow_up_date",
    "follow-up at": "follow_up_at",
    "follow up at": "follow_up_at",
    "department": "department",
    "contact": "contact",
    "plain-language summary": "plain_language",
    "plain language summary": "plain_language",
    "instructions": "instructions",
    "discharge instructions": "instructions",
}
LABEL_PATTERN = re.compile(
    r"^(" + "|".join(map(re.escape, LABELS)) + r")\s*:\s*(.*)$", re.IGNORECASE
)
DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")


class SummaryFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str | None = Field(None, max_length=200)
    discharge_date: date | None = None
    follow_up_date: date | None = None
    follow_up_at: AwareDatetime | None = None
    instructions: list[Instruction] = Field(default_factory=list, max_length=40)
    department: str | None = Field(None, max_length=160)
    contact: str | None = Field(None, max_length=180)
    plain_language: str | None = Field(None, max_length=3000)
    source_pages: list[PageNumber] = Field(default_factory=list, max_length=30)

    @field_validator("title", "department", "contact", "plain_language", "instructions")
    @classmethod
    def reject_null_bytes(cls, value: str | list[str] | None) -> str | list[str] | None:
        items = [value] if isinstance(value, str) else value or []
        if any("\x00" in item for item in items):
            raise ValueError("Remove null characters from the review.")
        return value


def date_in_source(value: str) -> date | None:
    if not DATE_PATTERN.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def time_in_source(value: str) -> datetime | None:
    try:
        timestamp = datetime.fromisoformat(value)
        return timestamp if timestamp.utcoffset() is not None else None
    except ValueError:
        return None


def extract_summary(pages: list[str]) -> SummaryFields:
    """Copy explicitly labeled source fields for clinician review."""
    fields = SummaryFields()
    for number, page in enumerate(pages, start=1):
        if not page:
            continue
        fields.source_pages.append(number)
        instruction_block = False
        for raw_line in page.splitlines():
            line = raw_line.strip()
            match = LABEL_PATTERN.match(line)
            if match:
                name, line = LABELS[match[1].lower()], match[2].strip()
                instruction_block = name == "instructions"
                if name in ("discharge_date", "follow_up_date"):
                    if getattr(fields, name) is None:
                        setattr(fields, name, date_in_source(line))
                elif name == "follow_up_at" and fields.follow_up_at is None:
                    fields.follow_up_at = time_in_source(line)
                elif name in {"title", "contact", "department", "plain_language"}:
                    limit = {
                        "title": 200,
                        "contact": 180,
                        "department": 160,
                        "plain_language": 3000,
                    }
                    if getattr(fields, name) is None and 0 < len(line) <= limit[name]:
                        setattr(fields, name, line)
            elif ":" in line and not line.startswith(("-", "•")):
                instruction_block = False
            if instruction_block and 0 < len(line) <= 1200 and len(fields.instructions) < 40:
                fields.instructions.append(line)
    return fields
