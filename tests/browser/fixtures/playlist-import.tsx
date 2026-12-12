import { createRoot } from "react-dom/client";
import { useState } from "react";
import { StudioShell } from "../../../src/studio/Studio";
import "../../../src/visualizer/player.css";

const callback = window.location.search;
const query = new URLSearchParams(callback);
const pendingAccount = query.has("pendingAccount");
const slowAccountToken = query.has("slowAccountToken");
const pendingImport = query.has("pendingImport");
const pendingLocalAudio = query.has("pendingLocalAudio");
const signInDraft = query.has("signInDraft");
const resumeDraft = query.has("resumeDraft");
const route = pendingAccount || slowAccountToken ? "/settings" : pendingLocalAudio ? "/local-audio" : resumeDraft ? "/import?resume=1"
  : signInDraft || pendingImport ? "/import" : callback ? `/import/spotify${callback}` : "/import";
window.history.replaceState(null, "", route);
let tokenReady = !slowAccountToken;
window.addEventListener("fixture-token-ready", () => { tokenReady = true; }, { once: true });
const getToken = async (options?: { skipCache: boolean }) => tokenReady
  ? (options?.skipCache ? "fixture-renewed-session" : "fixture-clerk-session") : new Promise<string>(() => {});
function RestoringSession() {
  const [ready, setReady] = useState(false);
  return <>
    <button type="button" onClick={() => setReady(true)}>Resolve test session</button>
    {ready ? <StudioShell key="fixture-session" signInAvailable getToken={getToken} sessionId="fixture-session" accountId="user_fixture" />
      : <StudioShell key="guest" signInAvailable={false} />}
  </>;
}
const root = document.getElementById("root");
if (root) createRoot(root).render(pendingAccount ? <StudioShell signInAvailable={false} />
  : pendingLocalAudio || pendingImport ? <RestoringSession />
  : signInDraft ? <StudioShell signInAvailable />
    : <StudioShell getToken={getToken} sessionId="fixture-session" accountId="user_fixture" />);
