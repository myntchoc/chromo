import { z } from "zod";
import type { MailEnv } from "./env";

export interface TestMailer {
  send(key: string): Promise<
    { kind: "accepted"; messageId: string } | { kind: "rejected" } | { kind: "unknown" }
  >;
}

const acceptedMessage = z.object({ id: z.uuid() });

export function resendTestMailer(config: MailEnv, transport: typeof fetch = fetch): TestMailer {
  return {
    async send(key) {
      try {
        const response = await transport("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
          headers: {
            authorization: `Bearer ${config.RESEND_API_KEY}`,
            "content-type": "application/json",
            "idempotency-key": key,
          },
          body: JSON.stringify({
            from: config.RESEND_FROM_EMAIL,
            to: [config.EMAIL_TEST_RECIPIENT],
            subject: "Chromo integration test",
            text: "This is a test message from Chromo.",
          }),
        });
        if (response.status >= 400 && response.status < 500 &&
          ![408, 409, 429].includes(response.status)) return { kind: "rejected" };
        if (!response.ok) return { kind: "unknown" };
        const accepted = acceptedMessage.safeParse(await response.json());
        return accepted.success ? { kind: "accepted", messageId: accepted.data.id } : { kind: "unknown" };
      } catch {
        return { kind: "unknown" };
      }
    },
  };
}
