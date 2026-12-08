import os

import pytest

from app.core.settings import Settings, load_settings
from app.modules.assistant.provider import ProviderError, answer


def test_live_provider_requires_configured_key() -> None:
    settings = Settings(_env_file=None, gemini_api_key=None, ai_provider="gemini")
    with pytest.raises(ProviderError) as error:
        answer(
            settings, [{"role": "user", "parts": [{"text": "Show me the fictional directory."}]}]
        )
    assert error.value.code == "provider_unconfigured"


@pytest.mark.skipif(
    os.environ.get("RUN_LIVE_GEMINI") != "1", reason="Opt-in Free-tier provider smoke test"
)
def test_live_gemini() -> None:
    settings = load_settings()
    assert settings.gemini_api_key is not None and settings.ai_provider == "gemini"
    result = answer(
        settings,
        [
            {
                "role": "user",
                "parts": [{"text": "List the available doctors using the list_doctors tool."}],
            }
        ],
    )
    assert any(
        part.get("functionCall", {}).get("name") == "list_doctors" for part in result["parts"]
    )
