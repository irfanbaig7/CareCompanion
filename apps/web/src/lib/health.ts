type HealthStatus = "ready" | "waiting" | "unreachable" | "unconfigured";

export async function readHealth(): Promise<HealthStatus> {
  const baseUrl = process.env.API_BASE_URL;
  if (!baseUrl) return "unconfigured";

  try {
    const url = new URL(baseUrl);
    const loopback = process.env.NODE_ENV === "development" && url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((!loopback && url.protocol !== "https:") || url.username || url.password) return "unconfigured";

    const response = await fetch(new URL("/health/ready", url), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });

    if (response.ok) return "ready";
    if (response.status === 503) return "waiting";
  } catch {
    return "unreachable";
  }

  return "unreachable";
}
