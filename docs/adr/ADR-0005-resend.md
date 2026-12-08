# ADR-0005 — Resend transactional email

- **Status** — Accepted, 2026-12-08. Live provider access and sender approval remain pending.
- **Context** — App mail needs a server-side transport. Clerk already owns authentication mail.
- **Decision** — Use the Resend HTTP API for a fixed, opt-in local test email. A server-configured Clerk test user and recipient are required. Reserve each send in PostgreSQL before contacting Resend. Pass the same key to Resend.
- **Alternatives** — Automatic welcome mail adds an account lifecycle and retry workflow. An arbitrary email endpoint exposes relay behavior.
- **Consequences** — One send attempt per configured run. An ambiguous outcome requires manual reconciliation before a new run. Provider acceptance and delivery are distinct. Delivery webhooks may follow a product need.
- **Security** — Off by default and restricted to local development. Use a restricted sending key and approved sender and recipient. Audit retains status and provider ID.
- **Verification** — Use a mocked HTTP transport to verify payload, errors, idempotency and concurrent requests. Live delivery requires sender verification and owner authorization.
- **Revisit trigger** — An approved product email template or delivery/bounce tracking requirement.

[Resend setup](https://resend.com/setup.md) · [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys)
