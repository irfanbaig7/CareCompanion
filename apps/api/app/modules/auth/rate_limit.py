from hmac import digest
from typing import cast

from redis import Redis
from redis.exceptions import RedisError

from app.core.settings import Settings
from app.modules.auth.errors import AuthError, unavailable
from app.modules.auth.security import signing_key

LOGIN_LIMIT_SCRIPT = """
local attempts = redis.call('INCR', KEYS[1])
if attempts == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return {attempts, redis.call('TTL', KEYS[1])}
"""


def enforce_login_limit(cache: Redis | None, email: str, settings: Settings) -> None:
    if cache is None:
        raise unavailable()

    account = digest(signing_key(settings).encode(), f"login:{email}".encode(), "sha256").hex()
    key = f"carecompanion:auth:{settings.app_env}:login:{account}"
    try:
        count, retry_after = cast(
            list[int], cache.eval(LOGIN_LIMIT_SCRIPT, 1, key, settings.login_window_seconds)
        )
    except RedisError:
        raise unavailable() from None

    if count > settings.login_attempt_limit:
        raise AuthError(
            429,
            "login_rate_limited",
            "Too many sign-in attempts. Wait a moment and try again.",
            headers={"Retry-After": str(max(1, retry_after))},
        )
