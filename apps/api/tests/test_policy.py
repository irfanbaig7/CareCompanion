import pytest

from app.modules.policies.service import ABSTAIN, evidence_answer, make_chunks, source_pages, terms


def test_chunks_keep_page_and_heading_and_overlap() -> None:
    paragraph = " ".join(f"word{i}" for i in range(410))
    chunks = make_chunks(["# Visiting hours\nVisitors arrive at four.", "# Billing\n" + paragraph])
    assert [(item.page, item.section) for item in chunks] == [
        (1, "Visiting hours"),
        (2, "Billing"),
        (2, "Billing"),
    ]
    assert "word350" in chunks[1].text and "word350" in chunks[2].text


def test_policy_evidence_is_quoted_and_unavailable_without_sources() -> None:
    assert evidence_answer([]) == ABSTAIN
    content = "The fictional hospital allows one visitor."
    assert evidence_answer([{"quote": content}]) == f"“{content}” [1]"
    with pytest.raises(ValueError, match="binary"):
        source_pages("incorrect.md", b"data\x00")


def test_policy_overlap_ignores_filler_and_normalizes_visiting_terms() -> None:
    assert not terms("Is it in the hospital?")
    assert terms("Can I visit?") == {"visit"}
    assert terms("Visitors may come in.") == {"visit", "come"}
