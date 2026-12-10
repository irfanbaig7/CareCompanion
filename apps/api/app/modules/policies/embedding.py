import math
from typing import Literal

import httpx

from app.core.settings import Settings
from app.modules.assistant.provider import ProviderError

MODEL = "gemini-embedding-001"
DIMENSIONS = 768


def embed(
    settings: Settings, text: str, task: Literal["RETRIEVAL_QUERY", "RETRIEVAL_DOCUMENT"]
) -> list[float]:
    if settings.gemini_api_key is None:
        raise ProviderError("embedding_unconfigured", "The Gemini embedding key is unavailable.")
    try:
        response = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:embedContent",
            headers={"x-goog-api-key": settings.gemini_api_key.get_secret_value()},
            json={
                "content": {"parts": [{"text": text}]},
                "taskType": task,
                "outputDimensionality": DIMENSIONS,
            },
            timeout=10,
        )
        if response.status_code == 429:
            raise ProviderError("embedding_quota", "The Gemini free embedding quota is busy.")
        response.raise_for_status()
        values = [float(value) for value in response.json()["embedding"]["values"]]
        if len(values) != DIMENSIONS or not all(math.isfinite(value) for value in values):
            raise ValueError("Invalid embedding.")
        norm = math.sqrt(sum(value * value for value in values))
        if norm == 0:
            raise ValueError("Empty embedding.")
        return [value / norm for value in values]
    except (httpx.HTTPError, KeyError, TypeError, ValueError, OverflowError):
        raise ProviderError("embedding_failed", "Gemini could not embed the policy text.") from None
