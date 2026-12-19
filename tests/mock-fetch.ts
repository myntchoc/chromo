import { vi } from "vitest";

export function mockFetch(...replies: object[]) {
  const fetcher = vi.fn<typeof fetch>();
  for (const reply of replies) fetcher.mockResolvedValueOnce(reply instanceof Response ? reply : Response.json(reply));
  return fetcher;
}
