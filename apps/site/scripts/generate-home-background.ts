import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

import { effect, frame, init, target } from "vgpu/node";
import type { ShaderSource } from "vgpu/node";

type BackgroundVariant = {
  readonly contentWidth: number;
  readonly filename: string;
  readonly height: number;
  readonly seams: readonly number[];
  readonly width: number;
};

// Measured from the font-settled `.home-features` layout at 1440px and 390px viewports.
const BACKGROUND_VARIANTS: readonly BackgroundVariant[] = [
  {
    contentWidth: 1120,
    filename: "silk-desktop.png",
    height: 6900,
    seams: [1005, 3217, 4607, 5523, 6087],
    width: 1440,
  },
  {
    contentWidth: 768,
    filename: "silk-mobile.png",
    height: 9474,
    seams: [1184, 4918, 6800, 7816, 8335],
    width: 768,
  },
];

// Rendered in horizontal bands so software WebGPU stays well below texture-height limits.
const TILE_HEIGHT = 1680;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const siteDir = path.resolve(import.meta.dirname, "..");
const backgroundsDir = path.join(siteDir, "src/features/home/backgrounds");
const shaderPath = path.join(backgroundsDir, "silk-full-dither.wgsl");

const siteRequire = createRequire(path.join(siteDir, "package.json"));
const vgpuRequire = createRequire(siteRequire.resolve("vgpu/package.json"));

const pngChunk = (type: string, data: Buffer) => {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, data.length + 8)),
    data.length + 8
  );
  return chunk;
};

// The shader quantizes every pixel to four fixed tones, so a 2-bit palette PNG is lossless and compact.
const encodeFourTonePng = (rgba: Buffer, width: number, height: number) => {
  const palette: [number, number, number][] = [];
  const lookup = new Map<number, number>();
  const rowBytes = Math.ceil(width / 4);
  const scanlines = Buffer.alloc((rowBytes + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (rowBytes + 1);
    for (let x = 0; x < width; x += 1) {
      const pixelOffset = (y * width + x) * 4;
      const r = rgba.readUInt8(pixelOffset);
      const g = rgba.readUInt8(pixelOffset + 1);
      const b = rgba.readUInt8(pixelOffset + 2);
      const key = r * 65_536 + g * 256 + b;
      let index = lookup.get(key);
      if (index === undefined) {
        index = palette.length;
        if (index >= 4) {
          throw new Error(
            `Expected at most 4 palette colors, found #${key.toString(16).padStart(6, "0")}.`
          );
        }
        palette.push([r, g, b]);
        lookup.set(key, index);
      }
      const byteIndex = rowStart + 1 + Math.floor(x / 4);
      const slotScale = 4 ** (3 - (x % 4));
      scanlines[byteIndex] = scanlines.readUInt8(byteIndex) + index * slotScale;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 2;
  ihdr[9] = 3;

  const plte = Buffer.alloc(palette.length * 3);
  for (const [index, [r, g, b]] of palette.entries()) {
    plte[index * 3] = r;
    plte[index * 3 + 1] = g;
    plte[index * 3 + 2] = b;
  }

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("PLTE", plte),
    pngChunk("IDAT", deflateSync(scanlines, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

const wgslPrepareModule: unknown = await import(
  pathToFileURL(vgpuRequire.resolve("@vgpu/wgsl/prepare")).href
);
if (
  typeof wgslPrepareModule !== "object" ||
  wgslPrepareModule === null ||
  !("prepareShader" in wgslPrepareModule) ||
  typeof wgslPrepareModule.prepareShader !== "function"
) {
  throw new Error("Expected prepareShader export from @vgpu/wgsl/prepare.");
}
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Resolved transitively through vgpu/package.json to avoid adding a direct @vgpu/wgsl dependency.
const prepareShader = wgslPrepareModule.prepareShader as (
  source: string
) => ShaderSource;
const shader = prepareShader(await readFile(shaderPath, "utf-8"));
const gpu = await init();

try {
  for (const variant of BACKGROUND_VARIANTS) {
    const paddedSeams = Array.from(
      { length: 8 },
      (_, index) => variant.seams[index] ?? -10_000
    );
    const chunks: Buffer[] = [];

    for (let y = 0; y < variant.height; y += TILE_HEIGHT) {
      const bandHeight = Math.min(TILE_HEIGHT, variant.height - y);
      const renderTarget = target(gpu, {
        format: "rgba8unorm",
        size: [variant.width, bandHeight],
      });
      const pass = effect(gpu, shader, {
        set: {
          params: {
            area: [variant.width, variant.height],
            contentWidth: variant.contentWidth,
            exposure: 1,
            origin: [0, y],
            seams: [paddedSeams.slice(0, 4), paddedSeams.slice(4, 8)],
            size: [variant.width, bandHeight],
          },
        },
      });
      frame(gpu, (f) => {
        f.pass(renderTarget, pass);
      });
      chunks.push(
        Buffer.from(
          await renderTarget.color.read({ mipLevel: 0, region: "all" })
        )
      );
      pass.dispose();
    }

    const png = encodeFourTonePng(
      Buffer.concat(chunks),
      variant.width,
      variant.height
    );
    const outputPath = path.join(backgroundsDir, variant.filename);
    await writeFile(outputPath, png);
    process.stdout.write(
      `Generated ${variant.filename} (${variant.width}x${variant.height}, ${png.length} bytes)\n`
    );
  }
} finally {
  gpu.dispose();
}
