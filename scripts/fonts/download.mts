// The download of a pinned font. A server that is busy for a moment (5xx) and a connection that drops get another
// try; any other answer (a 404) does not become right by asking again. What the bytes are, the caller checks.
export interface DownloadOptions {
  /** How long one try may take, in ms. */
  timeout: number;
  tries?: number;
  /** The first pause between two tries, in ms; each next one is twice as long. */
  pause?: number;
  read?: (address: string, init: RequestInit) => Promise<Response>;
}

export async function download(address: string, name: string, { timeout, tries = 4, pause = 2_000, read = fetch }: DownloadOptions): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    let why: string;
    let cause: unknown;
    try {
      const response = await read(address, { signal: AbortSignal.timeout(timeout) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      why = `the download answered ${response.status}`;
      if (response.status < 500) attempt = tries;
    } catch (failure) {
      cause = failure;
      why = `the download broke off (${failure instanceof Error ? failure.message : String(failure)})`;
    }
    if (attempt >= tries) throw new Error(`${name}: ${why}`, { cause });
    const wait = pause * 2 ** (attempt - 1);
    console.log(`${name}: ${why}; trying again in ${wait / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}
