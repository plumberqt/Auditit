import { build } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");
const distDir = resolve(rootDir, "dist");
const publicDir = resolve(rootDir, "public");
const isWatch = process.argv.includes("--watch");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createAudititIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = Math.max(0, Math.abs(x + 0.5 - cx) - (size / 2 - radius));
      const dy = Math.max(0, Math.abs(y + 0.5 - cy) - (size / 2 - radius));
      const dist = Math.hypot(dx, dy);

      if (dist > radius) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * 18);
      let g = Math.round(23 + t * 115);
      let b = Math.round(42 + (1 - t) * 185);
      const a = dist > radius - 1 ? Math.round((radius - dist) * 255) : 255;

      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const leftLeg = Math.abs(nx - (0.5 - (ny - 0.24) * 0.42)) < 0.08 && ny >= 0.24 && ny <= 0.78;
      const rightLeg = Math.abs(nx - (0.5 + (ny - 0.24) * 0.42)) < 0.08 && ny >= 0.24 && ny <= 0.78;
      const crossbar = Math.abs(ny - 0.58) < 0.065 && nx >= 0.36 && nx <= 0.64;

      if (leftLeg || rightLeg || crossbar) {
        r = 248;
        g = 250;
        b = 252;
      }

      const dotDist = Math.hypot(nx - 0.75, ny - 0.25);
      if (dotDist < 0.09) {
        r = 52;
        g = 211;
        b = 153;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function ensureIcons() {
  const iconsDir = resolve(publicDir, "icons");
  mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const target = resolve(iconsDir, `icon${size}.png`);
    if (!existsSync(target)) {
      writeFileSync(target, createAudititIconPng(size));
    }
  }
}

async function runBuild() {
  ensureIcons();
  if (existsSync(distDir)) {
    rmSync(distDir, { recursive: true, force: true });
  }
  mkdirSync(distDir, { recursive: true });
  cpSync(publicDir, distDir, { recursive: true });

  await build({
    configFile: false,
    root: rootDir,
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: "esbuild",
      watch: isWatch ? {} : null,
      lib: {
        entry: resolve(rootDir, "src/background/index.ts"),
        formats: ["es"],
        fileName: () => "service-worker.js",
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  await build({
    configFile: false,
    root: rootDir,
    plugins: [react()],
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: "esbuild",
      watch: isWatch ? {} : null,
      lib: {
        entry: resolve(rootDir, "src/content/index.tsx"),
        name: "AudititContent",
        formats: ["iife"],
        fileName: () => "content.js",
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
