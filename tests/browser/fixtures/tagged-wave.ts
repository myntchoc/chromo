import type { Page } from "@playwright/test";

export function seekAudio(page: Page) {
  return (seconds: number) => page.locator("audio").evaluate((audio, time) => {
    if (!(audio instanceof HTMLAudioElement)) throw new Error("The audio player is missing");
    audio.currentTime = time;
  }, seconds);
}

export function tagWave(audio: Buffer, ...tags: [string, Buffer][]) {
  const data = Buffer.concat(tags.flatMap(([frameId, bytes]) => {
    const frame = Buffer.alloc(10);
    frame.write(frameId);
    frame.writeUInt32BE(bytes.length, 4);
    return [frame, bytes];
  }));
  const tag = Buffer.alloc(10);
  tag.write("ID3");
  tag[3] = 3;
  const size = data.length;
  for (let index = 0; index < 4; index++) tag[9 - index] = (size >> (index * 7)) & 127;
  const chunk = Buffer.alloc(8);
  chunk.write("id3 ");
  chunk.writeUInt32LE(tag.length + size, 4);
  const tagged = Buffer.concat([audio, chunk, tag, data, Buffer.alloc(size % 2)]);
  tagged.writeUInt32LE(tagged.length - 8, 4);
  return tagged;
}
