// PNG/JPEG validation — M2-02.
// Magic-byte header verification, dimension extraction, size caps.
// SVG XML validation is regex/string based (no DOM dependency) so it runs in
// Node and browser alike.

export interface ImageInfo {
  mime_type: "image/png" | "image/jpeg";
  width: number;
  height: number;
  byte_size: number;
}

export interface ImageValidationResult {
  ok: boolean;
  info?: ImageInfo;
  errors: string[];
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = new Uint8Array([0xff, 0xd8, 0xff]);

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per image

function readUint32BE(data: Uint8Array, offset: number): number {
  return (
    (data[offset] << 24) |
    (data[offset + 1] << 16) |
    (data[offset + 2] << 8) |
    data[offset + 3]
  );
}

export function validateImage(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  if (bytes.length === 0) {
    errors.push("Empty file: no image data.");
    return { ok: false, errors };
  }

  if (bytes.length > MAX_IMAGE_BYTES) {
    errors.push(
      `Image exceeds maximum size (${bytes.length} bytes > ${MAX_IMAGE_BYTES} bytes).`,
    );
    return { ok: false, errors };
  }

  // PNG detection.
  if (bytes.length >= 8 && PNG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    return validatePng(bytes);
  }

  // JPEG detection.
  if (bytes.length >= 3 && JPEG_SIGNATURE.every((v, i) => bytes[i] === v)) {
    return validateJpeg(bytes);
  }

  errors.push("Unrecognized image format: not a valid PNG or JPEG file.");
  return { ok: false, errors };
}

function validatePng(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  // PNG: signature (8 bytes) then IHDR chunk.
  // IHDR: length (4) + "IHDR" (4) + width (4) + height (4) + ...
  if (bytes.length < 24) {
    errors.push("PNG file truncated: missing IHDR chunk.");
    return { ok: false, errors };
  }

  const ihdrLength = readUint32BE(bytes, 8);
  const ihdrType = new TextDecoder().decode(bytes.slice(12, 16));
  if (ihdrType !== "IHDR") {
    errors.push("PNG file missing IHDR chunk after signature.");
    return { ok: false, errors };
  }

  if (ihdrLength < 13) {
    errors.push("PNG IHDR chunk too small.");
    return { ok: false, errors };
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  if (width === 0 || height === 0) {
    errors.push(`PNG has zero dimension: ${width}x${height}.`);
    return { ok: false, errors };
  }

  return {
    ok: true,
    info: {
      mime_type: "image/png",
      width,
      height,
      byte_size: bytes.length,
    },
    errors: [],
  };
}

function validateJpeg(bytes: Uint8Array): ImageValidationResult {
  const errors: string[] = [];

  // JPEG: SOI (FFD8) then scan for SOF markers (FFC0-FFCE, excluding FFD0-FFD7 and FFD9-FFFD).
  // Dimensions are in SOF0 (FFC0) or other SOF markers.
  let offset = 2; // after SOI

  while (offset < bytes.length - 1) {
    // Find next 0xFF marker.
    while (offset < bytes.length && bytes[offset] !== 0xff) offset++;
    if (offset >= bytes.length - 1) break;

    const marker = bytes[offset + 1];

    // SOS (FFDA) starts scan data; stop looking.
    if (marker === 0xda) break;

    // RST markers (FFD0-FFD7) have no length parameter.
    if (marker >= 0xd0 && marker <= 0xd7) {
      offset += 2;
      continue;
    }

    // Other markers have a 2-byte length following.
    if (offset + 3 > bytes.length) break;
    const segLength = (bytes[offset + 2] << 8) | bytes[offset + 3];

    // SOF markers: FFC0-FFCE (except FFD0-FFD7).
    // DHT (FFC4), JPG (FFC8) and DAC (FFCC) lie in the same range but are no frame headers; a DHT often comes first.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      // SOF: length, precision(1), height(2), width(2), ...
      if (offset + 2 + segLength <= bytes.length) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];

        if (width === 0 || height === 0) {
          errors.push(`JPEG has zero dimension: ${width}x${height}.`);
          return { ok: false, errors };
        }

        return {
          ok: true,
          info: {
            mime_type: "image/jpeg",
            width,
            height,
            byte_size: bytes.length,
          },
          errors: [],
        };
      }
      break;
    }

    offset += 2 + segLength;
  }

  errors.push("JPEG file missing SOF frame header; dimensions unavailable.");
  return { ok: false, errors };
}

/** Very light SVG XML sanity check without a DOM parser. */
export function validateSvgXml(input: string): boolean {
  if (typeof input !== "string" || input.length === 0) {
    return false;
  }
  const trimmed = input.trim();
  if (!/^<svg\b/i.test(trimmed)) {
    return false;
  }
  const tags = trimmed.match(/<[^>]*>/g);
  if (!tags) {
    return false;
  }
  const stack: string[] = [];
  for (const tag of tags) {
    if (/^<\?/i.test(tag)) continue; // processing instruction
    if (/^<!DOCTYPE/i.test(tag)) continue; // doctype
    if (/^<!\[CDATA\[/i.test(tag)) continue; // CDATA section
    if (/^<!--/i.test(tag)) continue; // comment
    const closeMatch = tag.match(/^<\/(.+)>/i);
    if (closeMatch) {
      const name = closeMatch[1].trim().toLowerCase();
      if (stack.pop() !== name) {
        return false;
      }
    } else if (tag.trim().endsWith("/>")) {
      // Self-closing element.
      continue;
    } else {
      const openMatch = tag.match(/^<([a-zA-Z][a-zA-Z0-9]*)/);
      if (openMatch) {
        stack.push(openMatch[1].toLowerCase());
      }
    }
  }
  return stack.length === 0;
}
