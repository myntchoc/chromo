import type { Page } from "@playwright/test";
import { demoAudio } from "../../../src/visualizer/demo";

export async function attachWave(page: Page, name: string, bytes?: Buffer) {
  const buffer = bytes ?? Buffer.from(await demoAudio(50).arrayBuffer());
  await page.getByLabel("Audio file", { exact: true }).setInputFiles({ name, mimeType: "audio/wav", buffer });
}

export function attachCover(page: Page, name: string, buffer: Buffer) {
  return page.getByLabel("Album artwork (optional)", { exact: true }).setInputFiles({ name, mimeType: "image/png", buffer });
}

export function lyricUpload(name: string, text: string) {
  const mimeType = name.endsWith(".ttml") ? "application/ttml+xml" : "text/plain";
  return { name, mimeType, buffer: Buffer.from(text) };
}
