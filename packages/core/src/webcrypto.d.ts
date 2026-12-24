// Minimal ambient types for Web Crypto and TextEncoder/TextDecoder.
// These are available at runtime in Node >= 18 and in browsers. Declared here so
// `packages/core` (tsconfig lib: ES2023 only, no DOM) can typecheck asset hashing
// without pulling in the full DOM type library.

declare const crypto: {
  subtle: {
    digest(algorithm: string, data: ArrayBufferView): Promise<ArrayBuffer>;
  };
};

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  decode(input?: ArrayBufferView): string;
}
