import { afterEach, expect, mock, test } from "bun:test";
import { drawPaperPhotoPreview } from "./useImageDownscale";

const previousBitmap = Object.getOwnPropertyDescriptor(
  globalThis,
  "createImageBitmap",
);
afterEach(() => {
  if (previousBitmap)
    Object.defineProperty(globalThis, "createImageBitmap", previousBitmap);
  else Reflect.deleteProperty(globalThis, "createImageBitmap");
});

for (const cancelled of [false, true]) {
  test(`preview releases the full-resolution bitmap after ${cancelled ? "cancellation" : "drawing"}`, async () => {
    const close = mock(() => {});
    const drawImage = mock(() => {});
    const bitmap = { width: 4000, height: 3000, close };
    Object.defineProperty(globalThis, "createImageBitmap", {
      value: async () => bitmap,
      configurable: true,
    });
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
    const controller = new AbortController();
    const rendered = drawPaperPhotoPreview(
      new File([], "fictional.jpg"),
      canvas as unknown as HTMLCanvasElement,
      controller.signal,
    );
    if (cancelled) controller.abort();
    await rendered;
    expect(close).toHaveBeenCalledTimes(1);
    if (cancelled) expect(drawImage).not.toHaveBeenCalled();
    else expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 800, 600);
  });
}
