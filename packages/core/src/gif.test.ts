import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gifInfo, validateImage } from "./image";

interface Case {
  name: string;
  bytes: string;
  expect:
    | { ok: true; width: number; height: number; frames: number; loop_count: number | null; duration_ms: number }
    | { ok: false };
}

const cases = JSON.parse(
  readFileSync(new URL("./__fixtures__/gif-cases.json", import.meta.url), "utf8"),
) as Case[];

const decode = (encoded: string): Uint8Array => Uint8Array.from(Buffer.from(encoded, "base64"));

describe("gifInfo", () => {
  it.each(cases)("$name", ({ name, bytes, expect: wanted }) => {
    const info = gifInfo(decode(bytes));
    if (wanted.ok) {
      expect(info).toEqual({
        width: wanted.width,
        height: wanted.height,
        frames: wanted.frames,
        loop_count: wanted.loop_count,
        duration_ms: wanted.duration_ms,
      });
      const checked = validateImage(decode(bytes));
      expect(checked.ok).toBe(true);
      expect(checked.info).toMatchObject({ mime_type: "image/gif", width: wanted.width, height: wanted.height });
    } else {
      expect(info).toBeNull();
      // PNG bytes named GIF are still a PNG for validateImage; gifInfo is the GIF reader.
      if (!name.endsWith("png-bytes-named-gif")) expect(validateImage(decode(bytes)).ok).toBe(false);
    }
  });

  it("refuses a GIF with more than 1,000 frames", () => {
    // One frame, then 1,000 more image descriptors would be needed; instead take a valid file and
    // repeat its frame block until the count passes the cap, keeping the trailer last.
    const two = decode(cases.find((c) => c.name === "two-frames")!.bytes);
    const trailer = two.at(-1)!;
    expect(trailer).toBe(0x3b);
    const frames = two.subarray(0, -1);
    // The second frame starts at the second 0x2c descriptor after the first; split there.
    const firstDescriptor = frames.indexOf(0x2c);
    const secondDescriptor = frames.indexOf(0x2c, firstDescriptor + 1);
    const head = frames.subarray(0, secondDescriptor);
    const one = frames.subarray(secondDescriptor);
    const made = new Uint8Array(head.length + one.length * 1001 + 1);
    made.set(head, 0);
    for (let i = 0; i < 1001; i += 1) made.set(one, head.length + i * one.length);
    made[made.length - 1] = 0x3b;
    expect(gifInfo(made)).toBeNull();
  });

  it("accepts a clean end after the last whole frame without a trailer", () => {
    const still = decode(cases.find((c) => c.name === "still")!.bytes);
    expect(still.at(-1)).toBe(0x3b);
    expect(gifInfo(still.subarray(0, -1))).not.toBeNull();
  });
});
