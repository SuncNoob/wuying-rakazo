import { describe, expect, it, vi } from "vitest";
import { readMediaImages, saveGeneratedImage } from "./run-tools-files.js";

vi.mock("./run-tools-computer.js", () => ({ recordComputerAction: vi.fn(async () => {}) }));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = new Uint8Array([
  ...new TextEncoder().encode("RIFF"),
  0,
  0,
  0,
  0,
  ...new TextEncoder().encode("WEBP"),
]);

function fakeRun(files: Record<string, Uint8Array>) {
  const written: Array<{ path: string; content: Uint8Array }> = [];
  const ctx = {
    deps: {
      sandbox: {
        readFile: async (_computer: unknown, path: string) => {
          const file = files[path];
          if (!file) throw new Error("missing");
          return file;
        },
        writeFile: async (_computer: unknown, file: { path: string; content: Uint8Array }) => {
          written.push(file);
        },
      },
    },
    bot: { id: "bot-1" },
    computer: {
      mode: "dedicated",
      get: async () => ({ id: "computer-1" }),
      checkpoint: { markDirty: () => {} },
    },
    context: { signal: new AbortController().signal },
    secrets: [],
  };
  const call = (args: Record<string, unknown> = {}) =>
    ({ name: "generate_image", args, executionId: "call-1" }) as never;
  return { ctx: ctx as never, call, written };
}

describe("media images on the bot's computer", () => {
  it("reads PNG, JPEG and WebP by their bytes, keeping each role", async () => {
    const { ctx, call } = fakeRun({ "a.png": PNG, "b.jpg": JPEG, "c.webp": WEBP });
    await expect(
      readMediaImages(ctx, call(), [
        { role: "first_frame", path: "a.png" },
        { role: "reference", path: "b.jpg" },
        { role: "reference", path: "c.webp" },
      ]),
    ).resolves.toEqual({
      inputs: [
        { role: "first_frame", bytes: PNG, mimeType: "image/png" },
        { role: "reference", bytes: JPEG, mimeType: "image/jpeg" },
        { role: "reference", bytes: WEBP, mimeType: "image/webp" },
      ],
    });
  });

  it.each([
    [{ "notes.txt": new TextEncoder().encode("hello") }, "notes.txt", "is not a PNG, JPEG or WebP"],
    [{}, "gone.png", "Could not read gone.png"],
    [{ "big.png": new Uint8Array(10 * 1024 * 1024 + 1).fill(0x89) }, "big.png", "over 10 MB"],
  ])("says which image cannot be used: %s", async (files, path, message) => {
    const { ctx, call } = fakeRun(files);
    await expect(readMediaImages(ctx, call(), [{ role: "reference", path }])).resolves.toEqual({
      error: expect.stringContaining(message),
    });
  });

  it("refuses images that add up to more than one request can carry", async () => {
    const nine = new Uint8Array(9 * 1024 * 1024);
    nine.set(PNG);
    const { ctx, call } = fakeRun({ "a.png": nine, "b.png": nine, "c.png": nine, "d.png": nine });
    await expect(
      readMediaImages(
        ctx,
        call(),
        ["a.png", "b.png", "c.png", "d.png"].map((path) => ({ role: "reference" as const, path })),
      ),
    ).resolves.toEqual({ error: expect.stringContaining("over 30 MB") });
  });

  it("saves a generated image as a PNG where the call asked, or not at all", async () => {
    const { ctx, call, written } = fakeRun({});
    const output = { bytes: PNG, mimeType: "image/png" as const };
    await expect(
      saveGeneratedImage(ctx, call({ path: "library/characters/fox/sheet.jpg" }), output),
    ).resolves.toBe("library/characters/fox/sheet.png");
    await expect(saveGeneratedImage(ctx, call(), output)).resolves.toBeUndefined();
    expect(written).toEqual([{ path: "library/characters/fox/sheet.png", content: PNG }]);
  });
});
