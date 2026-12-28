// Synthetic GIF89a fixtures, with a solid colour on every frame. Uniform runs have a compact LZW
// representation, so the large fixture exercises decoding and drawing without a big archive.
export function solidGif(width: number, height: number, delays: number[]): Uint8Array {
  const word = (n: number) => [n & 255, n >> 8];
  const bytes = [
    ...Buffer.from("GIF89a"), ...word(width), ...word(height), 0x80, 0, 0,
    218, 34, 52, 23, 65, 209,
    0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0,
  ];

  for (const [index, delay] of delays.entries()) {
    bytes.push(0x21, 0xf9, 4, 4, ...word(delay), 0, 0, 0x2c, 0, 0, 0, 0, ...word(width), ...word(height), 0, 2);
    const compressed: number[] = [];
    let pending = 0;
    let bits = 0;
    let size = 3;
    const write = (value: number) => {
      pending |= value << bits;
      bits += size;
      while (bits >= 8) {
        compressed.push(pending & 255);
        pending >>>= 8;
        bits -= 8;
      }
    };
    write(4); // Clear.
    const colour = index % 2;
    let remaining = width * height;
    while (remaining > 0) {
      size = 3;
      write(colour);
      remaining -= 1;
      for (let run = 2; run <= 512 && remaining > 0; run++) {
        const used = Math.min(run, remaining);
        write(used === 1 ? colour : used + 4);
        remaining -= used;
        if (run + 5 === 1 << size) size += 1;
      }
      if (remaining > 0) write(4);
    }
    write(5); // End of information.
    if (bits > 0) compressed.push(pending);
    for (let at = 0; at < compressed.length; at += 255) {
      const block = compressed.slice(at, at + 255);
      bytes.push(block.length, ...block);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  return Uint8Array.from(bytes);
}
