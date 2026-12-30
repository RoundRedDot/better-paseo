import React from "react";
import TestRenderer, { act, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PathContext } from "../../client/ui/path-context";
import type { ImageFile } from "../../client/image-file";

type ImageRpcInput = { cwd: string; path: string; known?: string };
type ImageRpcOutput = {
  dataUri: string | null;
  mime: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
  error: string | null;
  version?: string | null;
  unchanged?: boolean;
  importPath?: string;
};

const { mockLoad, mockHostLoad, hostRpcState } = vi.hoisted(() => ({
  mockLoad: vi.fn<(input: ImageRpcInput) => Promise<ImageRpcOutput>>(),
  mockHostLoad: vi.fn<(serverId: string, input: ImageRpcInput) => Promise<ImageRpcOutput>>(),
  hostRpcState: { supported: true },
}));

vi.mock("@getpaseo/plugin/client", async () => {
  const React = await import("react");
  return {
    useRpc: () => React.useCallback((input: ImageRpcInput) => mockLoad(input), []),
    useHostRpc: () => {
      const call = React.useCallback((serverId: string, input: ImageRpcInput) => mockHostLoad(serverId, input), []);
      return hostRpcState.supported ? call : undefined;
    },
  };
});

import { KEPT_IMAGE_CHARS, readShownImage, resetKeptImages, useImageFile } from "../../client/image-file";
import { disablePerf, enablePerf, perfSnapshot, resetPerf } from "../../client/debug/perf";
import "./helpers/quiet-renderer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const firstResult: ImageRpcOutput = {
  dataUri: "data:image/png;base64,first",
  mime: "image/png",
  width: 640,
  height: 480,
  bytes: 123,
  error: null,
};
const firstFile: ImageFile = {
  dataUri: "data:image/png;base64,first",
  width: 640,
  height: 480,
  bytes: 123,
  error: null,
};
const secondResult: ImageRpcOutput = {
  dataUri: "data:image/png;base64,second",
  mime: "image/png",
  width: 320,
  height: 240,
  bytes: 456,
  error: null,
};
const secondFile: ImageFile = {
  dataUri: "data:image/png;base64,second",
  width: 320,
  height: 240,
  bytes: 456,
  error: null,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

type ConsumerProps = {
  id: string;
  path: string | undefined;
  cwd: string | null;
  onRender?: (file: ImageFile | null) => void;
};

function HookConsumer({ id, path, cwd, onRender }: ConsumerProps) {
  const file = useImageFile(path, cwd);
  onRender?.(file);
  return React.createElement("consumer", { id, file });
}

function consumers(items: readonly ConsumerProps[]) {
  return React.createElement(
    React.Fragment,
    null,
    ...items.map((item) => React.createElement(HookConsumer, { ...item, key: item.id })),
  );
}

function fileFor(renderer: ReactTestRenderer, id: string): ImageFile | null {
  const output = renderer.root.find((node) => (node.type as unknown) === "consumer" && node.props.id === id);
  return output.props.file as ImageFile | null;
}

let renderers = new Set<ReactTestRenderer>();

function mount(items: readonly ConsumerProps[]): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = TestRenderer.create(consumers(items));
  });
  renderers.add(renderer);
  return renderer;
}

function update(renderer: ReactTestRenderer, items: readonly ConsumerProps[]): void {
  act(() => renderer.update(consumers(items)));
}

function unmount(renderer: ReactTestRenderer): void {
  act(() => renderer.unmount());
  renderers.delete(renderer);
}

async function flushResolvedReads(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

beforeEach(() => {
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
});

async function advanceFrame(): Promise<void> {
  const callbacks = [...frames.values()];
  frames.clear();
  await act(async () => callbacks.forEach((callback) => callback(nextFrame * 16)));
}

afterEach(() => {
  for (const renderer of renderers) act(() => renderer.unmount());
  renderers = new Set();
  mockLoad.mockReset();
  mockHostLoad.mockReset();
  hostRpcState.supported = true;
  resetKeptImages();
  disablePerf();
  resetPerf();
  vi.unstubAllGlobals();
});

describe("useImageFile", () => {
  it.each([["web", 6], ["native", 3]] as const)("caps %s reads at %i and skips abandoned queued reads", async (os, limit) => {
    if (os === "web") vi.stubGlobal("document", { createElement: vi.fn() });
    const pending = Array.from({ length: limit }, () => deferred<ImageRpcOutput>());
    for (const read of pending) mockLoad.mockReturnValueOnce(read.promise);
    mockLoad.mockResolvedValue(firstResult);
    const cards = Array.from({ length: limit + 2 }, (_, i) => ({ id: String(i), path: i + ".png", cwd: "/" }));
    const joined = { ...cards[limit + 1]!, id: "joined" };
    const renderer = mount([...cards, joined]);
    expect(mockLoad).toHaveBeenCalledTimes(limit);
    update(renderer, [...cards.slice(0, limit), joined]);
    const quote = readShownImage(mockLoad, "/", "quote.png");
    expect(mockLoad).toHaveBeenCalledTimes(limit);
    await act(async () => {
      pending[0]!.reject(new Error("offline"));
      await quote;
      for (const read of pending.slice(1)) read.resolve(firstResult);
    });
    expect(mockLoad.mock.calls.slice(limit).map(([input]) => input.path)).toEqual([joined.path, "quote.png"]);
    await advanceFrame();
    expect(fileFor(renderer, "joined")).toEqual(firstFile);
  });

  it("waits for the preceding consumer's React commit before scheduling its frame", async () => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValue(pending.promise);
    const renderer = mount(["starter", "second"].map((id) => ({ id, path: "shot.png", cwd: "/workspace" })));
    await act(async () => {
      pending.resolve(firstResult);
      await pending.promise;
      await Promise.resolve();
      // React has not flushed this async act yet. Scheduling now lets rAF
      // race that commit and batch the starter with the second consumer.
      expect(frames.size).toBe(0);
    });
    expect(fileFor(renderer, "starter")).toEqual(firstFile);
    expect(fileFor(renderer, "second")).toBeNull();
    expect(frames.size).toBe(1);
    await advanceFrame();
    expect(fileFor(renderer, "second")).toEqual(firstFile);
  });

  it("delivers to the starter immediately and to later joiners one frame apart in join order", async () => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValue(pending.promise);
    const received: string[] = [];
    const consumer = (id: string): ConsumerProps => ({
      id, path: "shot.png", cwd: "/workspace",
      onRender: (file) => { if (file) received.push(id); },
    });
    const renderer = mount([consumer("starter"), consumer("second")]);
    update(renderer, [consumer("starter"), consumer("second"), consumer("third")]);

    await act(async () => {
      pending.resolve(firstResult);
      await pending.promise;
    });
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(received).toEqual(["starter"]);
    expect(fileFor(renderer, "second")).toBeNull();
    expect(fileFor(renderer, "third")).toBeNull();

    await advanceFrame();
    expect(received).toEqual(["starter", "second"]);
    expect(fileFor(renderer, "third")).toBeNull();
    await advanceFrame();
    expect(received).toEqual(["starter", "second", "third"]);
    expect(frames.size).toBe(0);
  });

  it.each(["reject", "error-result"])("delivers a shared %s in the same frame order", async (kind) => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValue(pending.promise);
    const renderer = mount(["starter", "second", "third"].map((id) => ({
      id, path: "shot.png", cwd: "/workspace",
    })));
    const failure = new Error("ENOENT: shot.png");
    await act(async () => {
      if (kind === "reject") pending.reject(failure);
      else pending.resolve({ ...firstResult, dataUri: null, error: failure.message });
      await pending.promise.catch(() => undefined);
    });
    expect(fileFor(renderer, "starter")?.error).toBe(failure.message);
    expect(fileFor(renderer, "second")).toBeNull();
    expect(fileFor(renderer, "third")).toBeNull();
    await advanceFrame();
    expect(fileFor(renderer, "second")?.error).toBe(failure.message);
    expect(fileFor(renderer, "third")).toBeNull();
    await advanceFrame();
    expect(fileFor(renderer, "third")?.error).toBe(failure.message);
    expect(mockLoad).toHaveBeenCalledTimes(1);
  });

  it("cancels a joiner's pending frame on unmount without updating it", async () => {
    const pending = deferred<ImageRpcOutput>();
    const render = vi.fn();
    mockLoad.mockReturnValue(pending.promise);
    const starter: ConsumerProps = { id: "starter", path: "shot.png", cwd: "/workspace" };
    const renderer = mount([starter, { ...starter, id: "removed", onRender: render }]);
    await act(async () => { pending.resolve(firstResult); await pending.promise; });
    const [id, callback] = [...frames.entries()][0]!;
    const rendersBeforeUnmount = render.mock.calls.length;

    update(renderer, [starter]);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(id);
    expect(frames.size).toBe(0);
    await advanceFrame();
    // An already queued callback also respects the per-consumer guard.
    act(() => callback(0));
    expect(render).toHaveBeenCalledTimes(rendersBeforeUnmount);
  });

  it("cancels an old path's delivery frame and reads the new path immediately", async () => {
    const oldRead = deferred<ImageRpcOutput>();
    const newRead = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);
    const starter: ConsumerProps = { id: "starter", path: "shot.png", cwd: "/workspace" };
    const renderer = mount([starter, { ...starter, id: "changed" }]);
    await act(async () => { oldRead.resolve(firstResult); await oldRead.promise; });
    const [id, callback] = [...frames.entries()][0]!;

    update(renderer, [starter, { ...starter, id: "changed", path: "new.png" }]);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(id);
    expect(fileFor(renderer, "changed")).toBeNull();
    await act(async () => { newRead.resolve(secondResult); await newRead.promise; });
    expect(fileFor(renderer, "changed")).toEqual(secondFile);
    act(() => callback(0));
    await advanceFrame();
    expect(fileFor(renderer, "changed")).toEqual(secondFile);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("skips a cancelled joiner without letting later joiners race the starter's commit", async () => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValue(pending.promise);
    const items = ["starter", "removed", "third"].map((id) => ({
      id, path: "shot.png", cwd: "/workspace",
    }));
    const renderer = mount(items);
    update(renderer, [items[0]!, items[2]!]);
    await act(async () => {
      pending.resolve(firstResult);
      await pending.promise;
      await Promise.resolve();
      expect(frames.size).toBe(0);
    });
    expect(fileFor(renderer, "starter")).toEqual(firstFile);
    expect(fileFor(renderer, "third")).toBeNull();
    expect(frames.size).toBe(1);
    await advanceFrame();
    expect(fileFor(renderer, "third")).toEqual(firstFile);
    expect(frames.size).toBe(0);
  });

  it("hands a held completed read to a later mount after the earlier joiner, without a second RPC", async () => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(secondResult);
    const first = mount(["starter", "waiting"].map((id) => ({
      id, path: "shot.png", cwd: "/workspace",
    })));
    await act(async () => { pending.resolve(firstResult); await pending.promise; });
    expect(fileFor(first, "waiting")).toBeNull();

    const later = mount([{ id: "later", path: "shot.png", cwd: "/workspace" }]);
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(fileFor(later, "later")).toBeNull();
    await advanceFrame();
    expect(fileFor(first, "waiting")).toEqual(firstFile);
    expect(fileFor(later, "later")).toBeNull();
    await advanceFrame();
    expect(fileFor(later, "later")).toEqual(firstFile);
    expect(frames.size).toBe(0);
  });

  it("never renders the previous image for a changed path, even on its first render", async () => {
    const next = deferred<ImageRpcOutput>();
    mockLoad.mockResolvedValueOnce(firstResult).mockReturnValueOnce(next.promise);
    const seen: Array<ImageFile | null> = [];
    const consumer = (path: string): ConsumerProps => ({ id: "image", path, cwd: "/workspace", onRender: (file) => seen.push(file) });
    const renderer = mount([consumer("old.png")]);
    await flushResolvedReads();
    expect(fileFor(renderer, "image")).toEqual(firstFile);
    seen.length = 0;
    update(renderer, [consumer("new.png")]);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((file) => file === null)).toBe(true);
    await act(async () => { next.resolve(secondResult); await next.promise; });
    expect(fileFor(renderer, "image")).toEqual(secondFile);
    // Switching back reads the old path again: the released read was dropped, not cached.
    seen.length = 0;
    mockLoad.mockResolvedValueOnce(firstResult);
    update(renderer, [consumer("old.png")]);
    expect(seen.every((file) => file === null)).toBe(true);
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenCalledTimes(3);
    expect(fileFor(renderer, "image")).toEqual(firstFile);
  });

  it("releases a cancelled joiner's hold so the next mount reads afresh once the last holder leaves", async () => {
    const pending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(secondResult);
    const starter: ConsumerProps = { id: "starter", path: "shot.png", cwd: "/workspace" };
    const renderer = mount([starter, { ...starter, id: "joiner" }]);
    update(renderer, [starter]);
    await act(async () => { pending.resolve(firstResult); await pending.promise; });
    expect(fileFor(renderer, "starter")).toEqual(firstFile);
    expect(frames.size).toBe(0);
    unmount(renderer);

    const again = mount([{ id: "again", path: "shot.png", cwd: "/workspace" }]);
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(fileFor(again, "again")).toEqual(secondFile);
  });

  it("clears an already loaded file before reading a changed path", async () => {
    const next = deferred<ImageRpcOutput>();
    mockLoad.mockResolvedValueOnce(firstResult).mockReturnValueOnce(next.promise);
    const renderer = mount([{ id: "image", path: "old.png", cwd: "/workspace" }]);
    await flushResolvedReads();
    expect(fileFor(renderer, "image")).toEqual(firstFile);
    update(renderer, [{ id: "image", path: "new.png", cwd: "/workspace" }]);
    expect(fileFor(renderer, "image")).toBeNull();
    await act(async () => { next.resolve(secondResult); await next.promise; });
    expect(fileFor(renderer, "image")).toEqual(secondFile);
  });

  it("shares one in-flight read between same-key consumers and probes only the real RPC", async () => {
    enablePerf();
    const pending = deferred<ImageRpcOutput>();
    const secondPending = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValueOnce(pending.promise).mockReturnValueOnce(secondPending.promise);

    const renderer = mount([
      { id: "first", path: "shot.png", cwd: "/workspace" },
      { id: "second", path: "shot.png", cwd: "/workspace" },
    ]);

    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(perfSnapshot().imageRpc).toEqual({ count: 1, duplicatesInFlight: 0 });

    await act(async () => {
      pending.resolve(firstResult);
      secondPending.resolve(secondResult);
      await Promise.all([pending.promise, secondPending.promise]);
    });
    expect(fileFor(renderer, "first")).toEqual(firstFile);
    await advanceFrame();
    expect(fileFor(renderer, "second")).toEqual(firstFile);
  });

  it("isolates the same image path across agents in one workspace", async () => {
    mockLoad.mockResolvedValueOnce({ ...firstResult, version: "v1" }).mockResolvedValueOnce(secondResult);
    const view = (agentId: string) => React.createElement(PathContext.Provider, {
      value: { agentId, cwd: "/workspace", roots: [], mode: "relative" },
    }, consumers([{ id: "shot", cwd: "/workspace", path: "/tmp/shot.png" }]));
    let renderer!: ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(view("a")); });
    renderers.add(renderer);
    await flushResolvedReads();
    expect(fileFor(renderer, "shot")).toEqual(firstFile);
    act(() => renderer.update(view("b")));
    expect(fileFor(renderer, "shot")).toBeNull();
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenLastCalledWith({ agentId: "b", cwd: "/workspace", path: "/tmp/shot.png" });
    expect(fileFor(renderer, "shot")).toEqual(secondFile);
  });

  it.each([
    ["different galleries", undefined, undefined],
    ["identical galleries", 10000, 23000],
  ] as const)("keeps previews and quoted bytes separate for replies with %s", async (_, timeA, timeB) => {
    const path = "/tmp/shot.png";
    const before = [path, "/tmp/detail.png"];
    const after = timeA === undefined ? [...before].reverse() : before;
    mockLoad.mockResolvedValueOnce({ ...firstResult, version: "v1" }).mockResolvedValueOnce(secondResult);
    const view = (imageBatch: string[], imageReplyAt?: number) => React.createElement(PathContext.Provider, {
      value: { agentId: "a", imageBatch, imageReplyAt, cwd: "/workspace", roots: [], mode: "relative" },
    }, consumers([{ id: "shot", cwd: "/workspace", path }]));
    let renderer!: ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(view(before, timeA)); });
    renderers.add(renderer);
    await flushResolvedReads();
    expect(fileFor(renderer, "shot")).toEqual(firstFile);
    act(() => renderer.update(view(after, timeB)));
    expect(fileFor(renderer, "shot")).toBeNull();
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenLastCalledWith({ agentId: "a", cwd: "/workspace", path, imageBatch: after, imageReplyAt: timeB });
    expect(fileFor(renderer, "shot")).toEqual(secondFile);
    await expect(readShownImage(mockLoad, "/workspace", path, "a", before, timeA)).resolves.toEqual(firstFile);
    await expect(readShownImage(mockLoad, "/workspace", path, "a", after, timeB)).resolves.toEqual(secondFile);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("imports only on request and shares the result with the gallery and quote action", async () => {
    const path = "~/shots/test.png";
    const importPath = "/home/alice/shots/test.png";
    const input = { agentId: "a", imageBatch: [path], imageReplyAt: 23, cwd: "/workspace" };
    mockLoad.mockResolvedValueOnce({ ...firstResult, dataUri: null, error: "Image is outside the workspace", importPath })
      .mockResolvedValueOnce({ ...secondResult, version: "attachment:test" });
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(React.createElement(PathContext.Provider, {
        value: { ...input, roots: [], mode: "relative" },
      }, consumers([{ id: "shot", cwd: input.cwd, path }])));
    });
    renderers.add(renderer);
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenCalledTimes(1);
    await act(async () => { await fileFor(renderer, "shot")!.importImage!(); });
    expect(mockLoad).toHaveBeenLastCalledWith({ ...input, path, importPath });
    expect(fileFor(renderer, "shot")).toEqual(secondFile);
    await expect(readShownImage(mockLoad, input.cwd, path, "a", [path], 23)).resolves.toEqual(secondFile);
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it("keeps different cwd and path pairs separate, including delimiter collisions", async () => {
    const cases: ConsumerProps[] = [
      { id: "cwd-a", path: "same.png", cwd: "/workspace/a" },
      { id: "cwd-b", path: "same.png", cwd: "/workspace/b" },
      { id: "path-a", path: "a.png", cwd: "/workspace" },
      { id: "path-b", path: "b.png", cwd: "/workspace" },
      // Both pairs become the same string if cwd and path are joined with ':'.
      { id: "colon-a", path: "frame.png", cwd: "/workspace:shots" },
      { id: "colon-b", path: "shots:frame.png", cwd: "/workspace" },
      // Both pairs become the same string if cwd and path are joined with '/'.
      { id: "slash-a", path: "shots/frame.png", cwd: "/workspace" },
      { id: "slash-b", path: "frame.png", cwd: "/workspace/shots" },
    ];
    const pending = cases.map(() => deferred<ImageRpcOutput>());
    mockLoad.mockImplementation(() => pending[mockLoad.mock.calls.length - 1]!.promise);

    mount(cases);

    await act(async () => {
      pending.forEach((request, index) => request.resolve({ ...firstResult, dataUri: `data:image/png;base64,${index}` }));
      await Promise.all(pending.map((request) => request.promise));
    });
    expect(mockLoad).toHaveBeenCalledTimes(cases.length);
  });

  it("starts a fresh read for a later mount after the previous read settles", async () => {
    mockLoad.mockResolvedValueOnce(firstResult).mockResolvedValueOnce(secondResult);

    const first = mount([{ id: "first", path: "shot.png", cwd: "/workspace" }]);
    await flushResolvedReads();
    expect(fileFor(first, "first")).toEqual(firstFile);
    unmount(first);

    const second = mount([{ id: "second", path: "shot.png", cwd: "/workspace" }]);
    await flushResolvedReads();

    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(fileFor(second, "second")).toEqual(secondFile);
  });

  it("shares a failure and retries on a new mount after it settles", async () => {
    const pending = deferred<ImageRpcOutput>();
    const failure = new Error("image read failed");
    mockLoad
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(secondResult);

    const renderer = mount([
      { id: "first", path: "shot.png", cwd: "/workspace" },
      { id: "second", path: "shot.png", cwd: "/workspace" },
    ]);
    expect(mockLoad).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.reject(failure);
      await pending.promise.catch(() => undefined);
    });
    const failedFile: ImageFile = { dataUri: null, width: null, height: null, bytes: null, error: failure.message };
    expect(fileFor(renderer, "first")).toEqual(failedFile);
    await advanceFrame();
    expect(fileFor(renderer, "second")).toEqual(failedFile);
    unmount(renderer);

    const retry = mount([{ id: "retry", path: "shot.png", cwd: "/workspace" }]);
    await flushResolvedReads();
    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(fileFor(retry, "retry")).toEqual(secondFile);
  });

  it("keeps the shared read alive when one consumer unmounts", async () => {
    const pending = deferred<ImageRpcOutput>();
    const removedConsumerRender = vi.fn();
    mockLoad.mockReturnValueOnce(pending.promise).mockReturnValueOnce(pending.promise);

    const renderer = mount([
      { id: "removed", path: "shot.png", cwd: "/workspace", onRender: removedConsumerRender },
      { id: "remaining", path: "shot.png", cwd: "/workspace" },
    ]);
    expect(mockLoad).toHaveBeenCalledTimes(1);

    update(renderer, [{ id: "remaining", path: "shot.png", cwd: "/workspace" }]);
    expect(removedConsumerRender).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(firstResult);
      await pending.promise;
    });

    await advanceFrame();
    expect(fileFor(renderer, "remaining")).toEqual(firstFile);
    expect(removedConsumerRender).toHaveBeenCalledTimes(1);
  });

  it("clears the old file on path change and ignores its later result", async () => {
    const oldRead = deferred<ImageRpcOutput>();
    const newRead = deferred<ImageRpcOutput>();
    mockLoad.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise);

    const renderer = mount([{ id: "image", path: "old.png", cwd: "/workspace" }]);
    update(renderer, [{ id: "image", path: "new.png", cwd: "/workspace" }]);

    expect(mockLoad).toHaveBeenCalledTimes(2);
    expect(fileFor(renderer, "image")).toBeNull();

    await act(async () => {
      oldRead.resolve(firstResult);
      await oldRead.promise;
    });
    expect(fileFor(renderer, "image")).toBeNull();

    await act(async () => {
      newRead.resolve(secondResult);
      await newRead.promise;
    });
    expect(fileFor(renderer, "image")).toEqual(secondFile);
  });

  describe("kept images", () => {
    const versioned = (result: ImageRpcOutput, version: string): ImageRpcOutput => ({ ...result, version });
    const unchanged: ImageRpcOutput = {
      dataUri: null, mime: null, width: null, height: null, bytes: null, error: null, version: "v1", unchanged: true,
    };

    it("draws a remounted card at its final size on the first render and confirms it with a stat", async () => {
      mockLoad.mockResolvedValueOnce(versioned(firstResult, "v1"));
      const first = mount([{ id: "first", path: "shot.png", cwd: "/workspace" }]);
      await flushResolvedReads();
      const drawn = fileFor(first, "first");
      expect(drawn).toEqual(firstFile);
      unmount(first);

      const confirm = deferred<ImageRpcOutput>();
      mockLoad.mockReturnValueOnce(confirm.promise);
      const seen: Array<ImageFile | null> = [];
      const again = mount([{ id: "again", path: "shot.png", cwd: "/workspace", onRender: (file) => seen.push(file) }]);
      expect(seen[0]).toBe(drawn);
      expect(mockLoad).toHaveBeenLastCalledWith({ cwd: "/workspace", path: "shot.png", known: "v1" });

      await act(async () => { confirm.resolve(unchanged); await confirm.promise; });
      expect(fileFor(again, "again")).toBe(drawn);
      expect(seen.every((file) => file === drawn)).toBe(true);
    });

    it("replaces the kept picture when the file changed on disk", async () => {
      mockLoad.mockResolvedValueOnce(versioned(firstResult, "v1"));
      {
        const done = mount([{ id: "first", path: "shot.png", cwd: "/workspace" }]);
        await flushResolvedReads();
        unmount(done);
      }

      mockLoad.mockResolvedValueOnce(versioned(secondResult, "v2"));
      const again = mount([{ id: "again", path: "shot.png", cwd: "/workspace" }]);
      expect(fileFor(again, "again")).toEqual(firstFile);
      await flushResolvedReads();
      expect(fileFor(again, "again")).toEqual(secondFile);
      unmount(again);

      mockLoad.mockResolvedValueOnce({ ...unchanged, version: "v2" });
      const third = mount([{ id: "third", path: "shot.png", cwd: "/workspace" }]);
      expect(mockLoad).toHaveBeenLastCalledWith({ cwd: "/workspace", path: "shot.png", known: "v2" });
      expect(fileFor(third, "third")).toEqual(secondFile);
      await flushResolvedReads();
      expect(fileFor(third, "third")).toEqual(secondFile);
    });

    it("shows a failure after a kept picture and forgets the copy", async () => {
      mockLoad.mockResolvedValueOnce(versioned(firstResult, "v1"));
      {
        const done = mount([{ id: "first", path: "shot.png", cwd: "/workspace" }]);
        await flushResolvedReads();
        unmount(done);
      }

      const missing: ImageRpcOutput = { ...unchanged, unchanged: undefined, version: null, error: "ENOENT" };
      mockLoad.mockResolvedValueOnce(missing);
      const again = mount([{ id: "again", path: "shot.png", cwd: "/workspace" }]);
      await flushResolvedReads();
      expect(fileFor(again, "again")).toEqual({ dataUri: null, width: null, height: null, bytes: null, error: "ENOENT" });
      unmount(again);

      mockLoad.mockResolvedValueOnce(versioned(secondResult, "v2"));
      const later = mount([{ id: "later", path: "shot.png", cwd: "/workspace" }]);
      expect(fileFor(later, "later")).toBeNull();
      expect(mockLoad).toHaveBeenLastCalledWith({ cwd: "/workspace", path: "shot.png" });
      await flushResolvedReads();
      expect(fileFor(later, "later")).toEqual(secondFile);
    });

    it("keeps drawing the kept picture when the confirming request itself fails", async () => {
      mockLoad.mockResolvedValueOnce(versioned(firstResult, "v1"));
      {
        const done = mount([{ id: "first", path: "shot.png", cwd: "/workspace" }]);
        await flushResolvedReads();
        unmount(done);
      }
      const failed = deferred<ImageRpcOutput>();
      mockLoad.mockReturnValueOnce(failed.promise);
      const again = mount([{ id: "again", path: "shot.png", cwd: "/workspace" }]);
      const drawn = fileFor(again, "again");
      await act(async () => {
        failed.reject(new Error("Host disconnected"));
        await failed.promise.catch(() => undefined);
      });
      expect(fileFor(again, "again")).toBe(drawn);
      expect(drawn).toEqual(firstFile);
    });

    it("draws the kept picture of the new path on a path change, never the old one", async () => {
      mockLoad.mockResolvedValueOnce(versioned(firstResult, "a1")).mockResolvedValueOnce(versioned(secondResult, "b1"));
      const consumer = (path: string, onRender?: (file: ImageFile | null) => void): ConsumerProps => ({
        id: "image", path, cwd: "/workspace", onRender,
      });
      const renderer = mount([consumer("a.png")]);
      await flushResolvedReads();
      update(renderer, [consumer("b.png")]);
      await flushResolvedReads();
      expect(fileFor(renderer, "image")).toEqual(secondFile);

      const seen: Array<ImageFile | null> = [];
      mockLoad.mockResolvedValueOnce(unchanged);
      update(renderer, [consumer("a.png", (file) => seen.push(file))]);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((file) => file?.dataUri === firstFile.dataUri)).toBe(true);
      await flushResolvedReads();
    });

    it("keeps no more than the budget, dropping the least recently read first", async () => {
      const big = (tag: string): ImageRpcOutput => ({
        ...firstResult, dataUri: `data:image/png;base64,${tag}${"A".repeat(Math.floor(KEPT_IMAGE_CHARS * 0.4))}`, version: tag,
      });
      mockLoad.mockResolvedValueOnce(big("a")).mockResolvedValueOnce(big("b"));
      {
        const done = mount([{ id: "a", path: "a.png", cwd: "/w" }, { id: "b", path: "b.png", cwd: "/w" }]);
        await flushResolvedReads();
        unmount(done);
      }

      // Reading a again makes b the oldest; c then pushes b out.
      mockLoad.mockResolvedValueOnce({ ...unchanged, version: "a" });
      {
        const done = mount([{ id: "a", path: "a.png", cwd: "/w" }]);
        await flushResolvedReads();
        unmount(done);
      }
      mockLoad.mockResolvedValueOnce(big("c"));
      {
        const done = mount([{ id: "c", path: "c.png", cwd: "/w" }]);
        await flushResolvedReads();
        unmount(done);
      }

      mockLoad.mockResolvedValue(unchanged);
      const after = mount([
        { id: "a", path: "a.png", cwd: "/w" },
        { id: "b", path: "b.png", cwd: "/w" },
        { id: "c", path: "c.png", cwd: "/w" },
      ]);
      expect(fileFor(after, "a")?.dataUri?.startsWith("data:image/png;base64,a")).toBe(true);
      expect(fileFor(after, "b")).toBeNull();
      expect(fileFor(after, "c")?.dataUri?.startsWith("data:image/png;base64,c")).toBe(true);
      await flushResolvedReads();
    });

    it("does not keep a picture larger than the whole budget", async () => {
      mockLoad.mockResolvedValueOnce({ ...firstResult, dataUri: "A".repeat(KEPT_IMAGE_CHARS + 1), version: "v1" });
      {
        const done = mount([{ id: "first", path: "huge.png", cwd: "/w" }]);
        await flushResolvedReads();
        unmount(done);
      }
      mockLoad.mockResolvedValueOnce(firstResult);
      const again = mount([{ id: "again", path: "huge.png", cwd: "/w" }]);
      expect(fileFor(again, "again")).toBeNull();
      expect(mockLoad).toHaveBeenLastCalledWith({ cwd: "/w", path: "huge.png" });
      await flushResolvedReads();
    });
  });

  describe("remote hosts", () => {
    it("reads foreign images through useHostRpc and keeps local and remote caches separate", async () => {
      mockLoad.mockResolvedValueOnce({ ...firstResult, version: "v-local" });
      mockHostLoad.mockResolvedValueOnce({ ...secondResult, version: "v-remote" });

      const local = mount([{ id: "local", path: "shot.png", cwd: "/workspace" }]);
      await flushResolvedReads();
      expect(fileFor(local, "local")).toEqual(firstFile);

      let remote!: ReactTestRenderer;
      act(() => {
        remote = TestRenderer.create(React.createElement(PathContext.Provider, {
          value: { roots: [], cwd: "/workspace", mode: "relative", foreign: true, remoteHostId: "studio", agentId: "agent-1", imageBatch: ["shot.png"] },
        }, consumers([{ id: "remote", cwd: "/workspace", path: "shot.png" }])));
      });
      renderers.add(remote);
      await flushResolvedReads();

      expect(mockLoad).toHaveBeenCalledTimes(1);
      expect(mockHostLoad).toHaveBeenCalledTimes(1);
      expect(mockHostLoad).toHaveBeenCalledWith("studio", {
        cwd: "/workspace",
        path: "shot.png",
        agentId: "agent-1",
        imageBatch: ["shot.png"],
        imageReplyAt: undefined,
      });
      expect(fileFor(remote, "remote")).toEqual(secondFile);
      expect(fileFor(local, "local")).toEqual(firstFile);
    });

    it("does not read foreign images on the local server when useHostRpc is unavailable", async () => {
      hostRpcState.supported = false;
      let remote!: ReactTestRenderer;
      act(() => {
        remote = TestRenderer.create(React.createElement(PathContext.Provider, {
          value: { roots: [], cwd: "/workspace", mode: "relative", foreign: true, remoteHostId: "studio" },
        }, consumers([{ id: "remote", cwd: "/workspace", path: "shot.png" }])));
      });
      renderers.add(remote);
      await flushResolvedReads();

      expect(mockLoad).not.toHaveBeenCalled();
      expect(mockHostLoad).not.toHaveBeenCalled();
      expect(fileFor(remote, "remote")).toBeNull();
    });
  });
});

