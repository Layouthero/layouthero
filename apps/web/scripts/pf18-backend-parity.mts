/**
 * PF18 — compare a crisp canvas2d picture with a WebGL picture at 1x and 2x.
 * SwiftShader in headless Chromium is a simulation, not a discrete GPU.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { PF18_CONTRACT, compareBackends } from "../../../packages/renderer/src/backendParity.ts";

const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), "../package.json"));
const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = require(path.join(repoDir, "node_modules/playwright/index.js")) as {
  chromium: {
    launch(options: { executablePath: string; headless: boolean; args: string[] }): Promise<{
      version(): string;
      newPage(): Promise<{ evaluate<T>(fn: (scale: number) => Promise<T>, scale: number): Promise<T> }>;
      close(): Promise<void>;
    }>;
  };
};

const chromeRoot = path.join(os.homedir(), ".cache/ms-playwright");
const chromiumDir = fs.readdirSync(chromeRoot).filter((entry) => /^chromium-\d+$/.test(entry)).sort().at(-1);
if (!chromiumDir) throw new Error(`no chromium in ${chromeRoot}`);
const executablePath = path.join(chromeRoot, chromiumDir, "chrome-linux64/chrome");
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage();

async function capture(scale: number) {
  return page.evaluate(async (deviceScale: number) => {
    const width = 64 * deviceScale;
    const height = 64 * deviceScale;
    const cpuCanvas = document.createElement("canvas");
    cpuCanvas.width = width;
    cpuCanvas.height = height;
    const cpu = cpuCanvas.getContext("2d", { alpha: true, colorSpace: "srgb" });
    if (!cpu) return { supported: false as const, reason: "canvas-2d-missing", width, height };
    cpu.fillStyle = "#000";
    cpu.fillRect(0, 0, width, height);
    cpu.fillStyle = "#fff";
    cpu.fillRect(10 * deviceScale, 0, deviceScale, height);
    cpu.fillStyle = "rgba(255,0,0,0.5)";
    cpu.fillRect(20 * deviceScale, 16 * deviceScale, 16 * deviceScale, 16 * deviceScale);
    const masked = document.createElement("canvas");
    masked.width = width;
    masked.height = height;
    const mask = masked.getContext("2d", { alpha: true, colorSpace: "srgb" });
    if (!mask) return { supported: false as const, reason: "mask-2d-missing", width, height };
    mask.fillStyle = "rgba(0,0,255,0.5)";
    mask.fillRect(36 * deviceScale, 12 * deviceScale, 24 * deviceScale, 24 * deviceScale);
    mask.globalCompositeOperation = "destination-in";
    mask.fillStyle = "#fff";
    mask.fillRect(40 * deviceScale, 16 * deviceScale, 16 * deviceScale, 16 * deviceScale);
    cpu.drawImage(masked, 0, 0);
    const cpuRgba = Array.from(cpu.getImageData(0, 0, width, height).data);

    const gpuCanvas = document.createElement("canvas");
    gpuCanvas.width = width;
    gpuCanvas.height = height;
    const gl = gpuCanvas.getContext("webgl", { premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) return { supported: false as const, reason: "webgl-context-unavailable", width, height, cpuRgba };
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vs || !fs) return { supported: false as const, reason: "shader-missing", width, height, cpuRgba };
    gl.shaderSource(vs, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }");
    gl.shaderSource(
      fs,
      `precision mediump float;
       uniform vec2 uSize;
       uniform float uScale;
       void main() {
         vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
         vec4 color = vec4(0.0, 0.0, 0.0, 1.0);
         if (p.x >= 10.0 * uScale && p.x < 11.0 * uScale) color = vec4(1.0, 1.0, 1.0, 1.0);
         if (p.x >= 20.0 * uScale && p.x < 36.0 * uScale && p.y >= 16.0 * uScale && p.y < 32.0 * uScale) color = vec4(0.5, 0.0, 0.0, 1.0);
         if (p.x >= 40.0 * uScale && p.x < 56.0 * uScale && p.y >= 16.0 * uScale && p.y < 32.0 * uScale) color = vec4(0.0, 0.0, 0.5, 1.0);
         gl_FragColor = color;
       }`,
    );
    gl.compileShader(vs);
    gl.compileShader(fs);
    const program = gl.createProgram();
    if (!program) return { supported: false as const, reason: "program-missing", width, height, cpuRgba };
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(program, "uSize"), width, height);
    gl.uniform1f(gl.getUniformLocation(program, "uScale"), deviceScale);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const gpuRgba = new Uint8Array(pixels.length);
    for (let y = 0; y < height; y += 1) {
      const src = (height - 1 - y) * width * 4;
      gpuRgba.set(pixels.subarray(src, src + width * 4), y * width * 4);
    }
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    return { supported: true as const, width, height, cpuRgba, gpuRgba: Array.from(gpuRgba), renderer };
  }, scale);
}

const scales = [];
for (const scale of PF18_CONTRACT.scales) {
  const frame = await capture(scale);
  if (!frame.supported || !("gpuRgba" in frame)) {
    scales.push({ scale, status: compareBackends({ width: frame.width, height: frame.height, rgba: new Uint8Array(frame.cpuRgba ?? []) }, null), renderer: null });
    continue;
  }
  const cpu = new Uint8Array(frame.cpuRgba);
  const gpu = new Uint8Array(frame.gpuRgba);
  const sampleAt = (image: Uint8Array, x: number, y: number) => {
    const offset = (y * frame.width + x) * 4;
    return Array.from(image.subarray(offset, offset + 4));
  };
  const x = 10 * scale;
  const redX = 24 * scale;
  const blueX = 44 * scale;
  const y = 20 * scale;
  scales.push({
    scale,
    renderer: frame.renderer,
    samples: {
      line: { cpu: sampleAt(cpu, x, y), gpu: sampleAt(gpu, x, y) },
      red: { cpu: sampleAt(cpu, redX, y), gpu: sampleAt(gpu, redX, y) },
      mask: { cpu: sampleAt(cpu, blueX, y), gpu: sampleAt(gpu, blueX, y) },
    },
    status: compareBackends({ width: frame.width, height: frame.height, rgba: cpu }, { width: frame.width, height: frame.height, rgba: gpu }),
  });
}
const browserVersion = browser.version();
await browser.close();
const forced = compareBackends({ width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) }, null);
const report = {
  simulation: "canvas2d vs WebGL SwiftShader",
  contract: PF18_CONTRACT,
  browser: browserVersion,
  executablePath,
  scales,
  unsupportedSeparateFromMismatch: forced,
};
console.log(JSON.stringify(report, null, 2));
