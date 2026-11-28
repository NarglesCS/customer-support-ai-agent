import "server-only";

export type SupportAgentRequestContext = {
  demoMode: boolean;
};

function isSameOrigin(request: Request) {
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    .trim();
  const host = forwardedHost || request.headers.get("host");
  const forwardedProtocol = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    .trim();
  const protocol = forwardedProtocol
    ? `${forwardedProtocol.replace(/:$/, "")}:`
    : new URL(request.url).protocol;
  const requestOrigin = host
    ? new URL(`${protocol}//${host}`).origin
    : new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin) return origin === requestOrigin;

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === requestOrigin;
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}

export async function getSupportAgentRequestContext(
  request: Request,
): Promise<
  | { context: SupportAgentRequestContext }
  | { response: Response }
> {
  if (!isSameOrigin(request)) {
    return {
      response: Response.json(
        { error: "This support-agent request origin is not allowed." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  if (process.env.NODE_ENV === "production") {
    return {
      response: Response.json(
        { error: "Production support-agent access requires authentication." },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }

  return { context: { demoMode: true } };
}
