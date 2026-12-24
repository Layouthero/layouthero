// Runs in the browser under test and posts what it measured back to the local runner.
import { runScenes } from "./scenes.ts";

const query = new URLSearchParams(location.search);
const errors: string[] = [];
addEventListener("error", (event) => errors.push(event.message));
addEventListener("unhandledrejection", (event) => errors.push(String(event.reason)));

async function main(): Promise<void> {
  let scenes: Awaited<ReturnType<typeof runScenes>> = [];
  try {
    const wasm = new Uint8Array(await (await fetch("/lh_adapter.wasm")).arrayBuffer());
    scenes = await runScenes(wasm, Number(query.get("samples") ?? 30));
  } catch (error) {
    errors.push(String(error));
  }
  const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  await fetch(`/result?browser=${query.get("browser")}`, {
    method: "POST",
    body: JSON.stringify({
      userAgent: navigator.userAgent,
      jsHeapBytes: memory?.usedJSHeapSize ?? null,
      crossOriginIsolated,
      scenes,
      errors,
    }),
  });
  document.body.textContent = "done";
}

void main();
