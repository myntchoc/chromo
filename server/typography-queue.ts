interface WorkerBindings {
  TYPOGRAPHY_WORKER_ORIGIN: string;
  TYPOGRAPHY_WORKER_TOKEN: string;
  TYPOGRAPHY_VERCEL_BYPASS?: string;
}

export default {
  async queue(batch, env): Promise<void> {
    const origin = URL.parse(env.TYPOGRAPHY_WORKER_ORIGIN);
    if (!origin || origin.origin !== env.TYPOGRAPHY_WORKER_ORIGIN || origin.protocol !== "https:" ||
        !origin.hostname.endsWith(".vercel.app") || !/^[A-Za-z0-9_-]{43,128}$/.test(env.TYPOGRAPHY_WORKER_TOKEN)) {
      throw new Error("Invalid typography queue worker configuration");
    }
    const headers = new Headers({ authorization: `Bearer ${env.TYPOGRAPHY_WORKER_TOKEN}` });
    if (env.TYPOGRAPHY_VERCEL_BYPASS) {
      headers.set("x-vercel-protection-bypass", env.TYPOGRAPHY_VERCEL_BYPASS);
    }
    for (const message of batch.messages) {
      if (typeof message.body !== "string" || !/^[a-f0-9]{64}$/.test(message.body)) {
        message.ack();
        continue;
      }
      const response = await fetch(new URL(`/process/${message.body}`, origin), {
        method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(110_000),
      });
      await response.body?.cancel();
      if (response.status === 204) {
        message.ack();
      } else if (response.status === 409) {
        const seconds = Number(response.headers.get("retry-after"));
        message.retry({ delaySeconds: Number.isInteger(seconds) && seconds > 0 ? Math.min(seconds, 43_200) : 60 });
      } else {
        throw new Error(`Typography worker returned HTTP ${response.status}`);
      }
    }
  },
} satisfies ExportedHandler<WorkerBindings, string>;
