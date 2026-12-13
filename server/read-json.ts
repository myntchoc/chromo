export async function readBoundedText(message: Pick<Request, "body">, maxBytes: number): Promise<string | undefined> {
  const reader = message.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) return undefined;
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return undefined;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export async function readBoundedJson(message: Pick<Request, "body">, maxBytes: number): Promise<unknown> {
  const text = await readBoundedText(message, maxBytes);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
