# ADR-0007 — Optional infrastructure

- **Status** — Accepted, 2026-12-08.
- **Context** — Music providers, playback and licensed assets have separate rights and operational requirements.
- **Decision** — Defer R2 until authorized uploads exist, Queues until durable work exceeds request lifetimes, and Hyperdrive until measured connection or latency needs. Revisit turnstile if anonymous write surfaces are introduced.
- **Alternatives** — Provisioning these services up front increases cost and configuration surface without supporting the foundation milestone.
- **Consequences** — This milestone ends after account, preferences, mail transport and deployment verification. Figma, mascot, playback and product provider integration remain separately scoped.
- **Security** — Each new provider requires a capability, permissions and retention review before storing data.
- **Verification** — Audit dependencies and configured resources of the foundation.
- **Revisit trigger** — An approved feature supplies a concrete requirement and verification criteria.
