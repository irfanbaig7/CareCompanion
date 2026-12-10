import re
from urllib.parse import quote, urlsplit

import httpx

from app.core.settings import Settings
from app.modules.auth.errors import AuthError
from app.modules.documents.pdf import MAX_PDF_BYTES


class PrivateStorage:
    def __init__(self, config: Settings) -> None:
        base = urlsplit(str(config.supabase_url or ""))
        bucket = config.supabase_bucket or ""
        key = config.supabase_service_role_key
        if (
            base.scheme != "https"
            or not base.netloc
            or base.netloc != base.hostname
            or not base.netloc.endswith(".supabase.co")
            or base.path not in ("", "/")
            or base.query
            or base.fragment
            or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}", bucket)
            or key is None
        ):
            raise AuthError(503, "storage_unconfigured", "Private document storage is unavailable.")
        self.base = f"https://{base.netloc}/storage/v1"
        self.bucket = bucket
        secret = key.get_secret_value()
        self.headers = {"apikey": secret}
        if not secret.startswith("sb_secret_"):
            self.headers["Authorization"] = f"Bearer {secret}"

    def _check_bucket(self, client: httpx.Client) -> None:
        response = client.get(f"{self.base}/bucket/{self.bucket}")
        response.raise_for_status()
        if response.json().get("public") is not False:
            raise AuthError(
                503, "storage_unconfigured", "The document storage bucket must be private."
            )

    def put(self, key: str, content: bytes, mime: str = "application/pdf") -> None:
        try:
            with httpx.Client(headers=self.headers, timeout=12, follow_redirects=False) as client:
                self._check_bucket(client)
                response = client.post(
                    f"{self.base}/object/{self.bucket}/{quote(key, safe='/')}",
                    headers={"Content-Type": mime, "x-upsert": "true"},
                    content=content,
                )
                response.raise_for_status()
        except (httpx.HTTPError, ValueError, AttributeError):
            raise AuthError(503, "storage_unavailable", "The file could not be stored.") from None

    def get(self, key: str, max_bytes: int = MAX_PDF_BYTES) -> bytes:
        try:
            with httpx.Client(headers=self.headers, timeout=12, follow_redirects=False) as client:
                self._check_bucket(client)
                url = f"{self.base}/object/authenticated/{self.bucket}/{quote(key, safe='/')}"
                with client.stream("GET", url) as response:
                    if response.status_code == 404:
                        raise AuthError(404, "file_unavailable", "The stored file is unavailable.")
                    response.raise_for_status()
                    data = bytearray()
                    for chunk in response.iter_bytes(chunk_size=64 * 1024):
                        data.extend(chunk)
                        if len(data) > max_bytes:
                            raise AuthError(
                                503, "storage_file_size", "The stored file is too large."
                            )
            return bytes(data)
        except (httpx.HTTPError, ValueError, AttributeError):
            raise AuthError(503, "storage_unavailable", "The file could not be read.") from None
