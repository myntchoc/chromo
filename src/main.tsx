import { ClerkProvider, SignInButton, SignUpButton, UserButton, useAuth } from "@clerk/react";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { identityResponse } from "../shared/contracts";

function Account() {
  const { isLoaded, isSignedIn, getToken, sessionId } = useAuth();
  if (!isLoaded) return <p role="status">Loading account…</p>;
  if (!isSignedIn) {
    return (
      <p>
        <SignInButton mode="modal"><button type="button">Sign in</button></SignInButton>{" "}
        <SignUpButton mode="modal"><button type="button">Create account</button></SignUpButton>
      </p>
    );
  }
  return <><UserButton /><AccountCheck key={sessionId} getToken={getToken} /></>;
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
        credentials: "omit",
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

function App() {
  const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
  const accountPage = ["/account", "/account/"].includes(window.location.pathname);
  return (
    <main>
      <h1>Chromo</h1>
      {accountPage ? (
        <section aria-labelledby="account-heading">
          <h2 id="account-heading">Account</h2>
          {key ? <ClerkProvider publishableKey={key} afterSignOutUrl="/account"><Account /></ClerkProvider>
            : <p>Account sign-in is unavailable in this environment.</p>}
          <a href="/">Home</a>
        </section>
      ) : <a href="/account">Account</a>}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");
createRoot(root).render(<App />);
