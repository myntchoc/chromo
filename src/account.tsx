import { ClerkProvider, SignInButton, SignUpButton, UserButton, useAuth, useSession } from "@clerk/react";
import { useCallback, useState } from "react";
import { identityResponse } from "../shared/contracts";
import { playlistResumePath, playlistSignInPath } from "./studio/playlist-sign-in";
import { StudioShell } from "./studio/Studio";

function Account() {
  const { isLoaded, isSignedIn, getToken, sessionId } = useAuth();
  const fromPlaylist = window.location.pathname + window.location.search === playlistSignInPath;
  const returnPath = fromPlaylist ? playlistResumePath : undefined;
  if (!isLoaded) return <p role="status">Loading account…</p>;
  if (!isSignedIn) {
    return (
      <p>
        <SignInButton mode="modal" forceRedirectUrl={returnPath} signUpForceRedirectUrl={returnPath}><button type="button">Sign in</button></SignInButton>{" "}
        <SignUpButton mode="modal" forceRedirectUrl={returnPath} signInForceRedirectUrl={returnPath}><button type="button">Create account</button></SignUpButton>
      </p>
    );
  }
  return <>
    <UserButton />
    {returnPath && <p><a href={returnPath}>Continue playlist import</a></p>}
    <AccountCheck key={sessionId} getToken={getToken} />
  </>;
}

function AccountCheck({ getToken }: { getToken: () => Promise<string | null> }) {
  const [status, setStatus] = useState("");
  const [checking, setChecking] = useState(false);

  async function checkAccount() {
    setChecking(true);
    setStatus("Checking account connection…");
    try {
      const token = await getToken();
      if (!token) throw new Error("No active session");
      const response = await fetch("/api/me", {
        headers: { authorization: `Bearer ${token}` },
        credentials: "same-origin",
        redirect: "error",
      });
      if (!response.ok) {
        setStatus(response.status === 503 ? "Account service is unavailable." : "Account verification failed.");
        return;
      }
      identityResponse.parse(await response.json());
      setStatus("Account connection verified.");
    } catch {
      setStatus("Account verification failed.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <p><button type="button" onClick={checkAccount} disabled={checking}>Check account connection</button></p>
      <p role="status">{status}</p>
    </>
  );
}

function SessionStudio() {
  const { isLoaded, isSignedIn, sessionId, userId } = useAuth();
  const { isLoaded: sessionLoaded, session } = useSession();
  const getToken = useCallback((options?: { skipCache: boolean }) => session?.getToken(options) ?? Promise.resolve(null), [session]);
  if ((!isLoaded || !sessionLoaded) && window.location.pathname === "/import/spotify") return <p role="status">Restoring your Chromo session…</p>;
  const signedIn = Boolean(isLoaded && sessionLoaded && isSignedIn && sessionId && userId && session?.id === sessionId);
  return <StudioShell key={signedIn ? `${sessionId}:${userId}` : "guest"} getToken={signedIn ? getToken : undefined}
    signInAvailable={isLoaded && sessionLoaded && (!isSignedIn || signedIn)} sessionId={signedIn ? sessionId ?? undefined : undefined} accountId={signedIn ? userId ?? undefined : undefined} />;
}

export function ConfiguredAccount({ publishableKey }: { publishableKey: string }) {
  return <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/account"><Account /></ClerkProvider>;
}

export function ConfiguredStudio({ publishableKey }: { publishableKey: string }) {
  return <ClerkProvider publishableKey={publishableKey}><SessionStudio /></ClerkProvider>;
}
