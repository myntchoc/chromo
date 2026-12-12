import { getEventListeners } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmbeddedMediaReader } from "../src/visualizer/embedded-media";

const { WorkerFixture, workers } = vi.hoisted(() => {
  const workers: WorkerFixture[] = [];
  class WorkerFixture extends EventTarget {
    postMessage = vi.fn<(request: { file: File; skipCover: boolean }) => void>();
    terminate = vi.fn();

    constructor() {
      super();
      workers.push(this);
    }
  }
  return { WorkerFixture, workers };
});

vi.mock("../src/visualizer/embedded-media.worker?worker", () => ({ default: WorkerFixture }));

beforeEach(() => {
  workers.length = 0;
  vi.stubGlobal("Worker", WorkerFixture);
});
afterEach(() => vi.unstubAllGlobals());

describe("local audio tag reads", () => {
  it("shares the pending read with the player and skips a superseded selection", async () => {
    const reader = createEmbeddedMediaReader();
    reader.prepare();
    const worker = workers[0];
    if (!worker) throw new Error("Expected a prepared worker");
    const firstFile = new File([], "first.wav");
    const latestFile = new File([], "latest.wav");
    const first = reader.read(firstFile, false);
    expect(reader.read(firstFile, true)).toBe(first);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ file: firstFile, skipCover: false }));
    const discarded = reader.read(new File([], "discarded.wav"), false);
    const latest = reader.read(latestFile, false);
    const firstMedia = { details: { title: "First" }, lyrics: [] };
    worker.dispatchEvent(new MessageEvent("message", { data: firstMedia }));
    await expect(first).resolves.toEqual(firstMedia);
    await expect(discarded).resolves.toBeUndefined();
    await vi.waitFor(() => expect(worker.postMessage.mock.calls).toEqual([[{ file: firstFile, skipCover: false }], [{ file: latestFile, skipCover: false }]]));
    const latestMedia = { details: { title: "Latest" }, lyrics: [] };
    worker.dispatchEvent(new MessageEvent("message", { data: latestMedia }));
    await expect(latest).resolves.toEqual(latestMedia);
    expect(workers).toHaveLength(1);
    expect(getEventListeners(worker, "message")).toHaveLength(0);
    expect(getEventListeners(worker, "error")).toHaveLength(1);
    reader.close();
  });

  it("terminates the reader and clears submitted and waiting reads when its session closes", async () => {
    const reader = createEmbeddedMediaReader();
    const first = reader.read(new File([], "first.wav"), false);
    await vi.waitFor(() => expect(workers[0]?.postMessage).toHaveBeenCalledOnce());
    const waiting = reader.read(new File([], "waiting.wav"), false);
    reader.close();
    await expect(first).resolves.toBeUndefined();
    await expect(waiting).resolves.toBeUndefined();
    expect(workers[0]?.terminate).toHaveBeenCalledOnce();
    expect(workers[0]?.postMessage).toHaveBeenCalledOnce();
    expect(workers).toHaveLength(1);
  });
});
