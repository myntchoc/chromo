import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { StudioShell } from "./studio/Studio";

function AccountPage({ children }: { children: ReactNode }) {
  return (
    <main>
      <h1>Chromo</h1>
      <section aria-labelledby="account-heading">
        <h2 id="account-heading">Account</h2>
        {children}
        <a href="/">Home</a>
      </section>
    </main>
  );
}

const container = document.getElementById("root");
if (!container) throw new Error("Missing application root");
const root = createRoot(container);
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const accountPage = ["/account", "/account/"].includes(window.location.pathname);
if (accountPage) document.title = "Account | Chromo";

function render(content: ReactNode) {
  root.render(accountPage ? <AccountPage>{content}</AccountPage> : content);
}

if (publishableKey) {
  render(<p role="status">Loading account…</p>);
  void import("./account").then(({ ConfiguredAccount, ConfiguredStudio }) => {
    render(accountPage ? <ConfiguredAccount publishableKey={publishableKey} /> : <ConfiguredStudio publishableKey={publishableKey} />);
  }, () => {
    render(<p role="status">Account could not load. Reload the page to retry.</p>);
  });
} else {
  render(accountPage ? <p>Account sign-in is unavailable in this environment.</p> : <StudioShell />);
}
