import { z } from "zod";
import { neonDatabaseUrl } from "../server/env";

const endpointResponse = z.object({
  endpoint: z.object({ host: z.string(), branch_id: z.string().regex(/^br-[a-z0-9-]+$/), type: z.literal("read_write") }),
});
const branchResponse = z.object({
  branch: z.object({ name: z.enum(["development", "preview"]), default: z.literal(false), protected: z.literal(false) }),
});

const migrationEnv = z.object({
  DATABASE_URL: neonDatabaseUrl,
  NEON_API_KEY: z.string().trim().min(1),
  NEON_PROJECT_ID: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
});

export async function verifyMigrationTarget(
  target: "development" | "preview",
  env: Partial<z.input<typeof migrationEnv>>,
  transport: typeof fetch = fetch,
): Promise<string> {
  const config = migrationEnv.safeParse(env);
  if (!config.success) {
    throw new Error("Set NEON_PROJECT_ID, NEON_API_KEY, and DATABASE_URL for the direct Neon branch.");
  }
  const { DATABASE_URL, NEON_API_KEY, NEON_PROJECT_ID } = config.data;
  const url = new URL(DATABASE_URL);
  const host = url.hostname;
  const endpointId = host.split(".")[0];
  if (!endpointId || endpointId.endsWith("-pooler")) {
    throw new Error("Use a direct Neon hostname for migrations.");
  }
  const verifiedOptions = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    if ((name !== "sslmode" && name !== "channel_binding") || value !== "require" || verifiedOptions.has(name)) {
      throw new Error("Unsupported or repeated Neon migration URL option. Use sslmode=require and optionally channel_binding=require.");
    }
    verifiedOptions.set(name, value);
  }
  async function metadata(path: string): Promise<unknown> {
    const response = await transport(`https://console.neon.tech/api/v2/projects/${NEON_PROJECT_ID}/${path}`, {
      headers: { authorization: `Bearer ${NEON_API_KEY}` },
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error("Could not verify Neon branch metadata.");
    return response.json();
  }

  const endpoint = endpointResponse.safeParse(await metadata(`endpoints/${endpointId}`));
  if (!endpoint.success || endpoint.data.endpoint.host !== host) {
    throw new Error("Connection hostname is not a writable endpoint in the selected Neon project.");
  }
  const branch = branchResponse.safeParse(await metadata(`branches/${endpoint.data.endpoint.branch_id}`));
  if (!branch.success || branch.data.branch.name !== target) {
    throw new Error(`Only the non-default, unprotected ${target} branch can be migrated by this command.`);
  }
  url.search = verifiedOptions.toString();
  return url.href;
}
