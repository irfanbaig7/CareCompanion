class AuthError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.headers = headers


def unavailable() -> AuthError:
    return AuthError(503, "auth_unavailable", "Authentication is temporarily unavailable.")


def unauthenticated() -> AuthError:
    return AuthError(401, "unauthenticated", "Please sign in to continue.")
