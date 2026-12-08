import { createClerkClient } from "@clerk/backend";
import { userId, type UserId } from "../shared/contracts";
import type { AuthEnv } from "./env";

export async function authenticate(request: Request, env: AuthEnv): Promise<UserId | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer [\w.-]+$/i.test(authorization)) return null;

  const clerk = createClerkClient({
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
    secretKey: env.CLERK_SECRET_KEY,
    jwtKey: env.CLERK_JWT_KEY,
    telemetry: { disabled: true },
  });
  const state = await clerk.authenticateRequest(new Request(request.url, {
    headers: { authorization },
  }), {
    acceptsToken: "session_token",
    authorizedParties: env.ALLOWED_ORIGINS,
    issuer: env.CLERK_ISSUER,
    audience: env.CLERK_JWT_AUDIENCE,
  });

  const session = state.toAuth();
  if (!session) return null;
  const { sessionClaims: claims, userId: subject, sessionId } = session;
  if (!sessionId || !claims || claims.iss !== env.CLERK_ISSUER ||
    claims.azp !== new URL(request.url).origin) return null;

  const audience = claims.aud;
  const expectedAudience = env.CLERK_JWT_AUDIENCE;
  const audienceMatches = expectedAudience
    ? audience === expectedAudience || (Array.isArray(audience) && audience.includes(expectedAudience))
    : audience === undefined;
  if (!audienceMatches) return null;
  return userId.safeParse(subject).data ?? null;
}
