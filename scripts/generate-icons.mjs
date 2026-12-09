// Generates PWA home-screen icons from ./source-earth.jpg (earth photo).
// Reproducible: `npm install` (sharp is a devDependency), then `node scripts/generate-icons.mjs`.
// Steps: center square crop -> resize. Maskable gets ~10% padding per side
// on a background sampled from the source image edge (dark navy).
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import sharp from "sharp";

const SRC = fileURLToPath(new URL("../source-earth.jpg", import.meta.url));
const OUT = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

if (!existsSync(SRC)) {
  throw new Error(
    "source photo not found at ./source-earth.jpg (canonical: 画像保存/S__40247298.jpg). Place the earth photo there, then rerun node scripts/generate-icons.mjs",
  );
}

const meta = await sharp(SRC).metadata();
if (!meta.width || !meta.height) throw new Error("cannot read source dimensions");
const side = Math.min(meta.width, meta.height);
const left = Math.floor((meta.width - side) / 2);
const top = Math.floor((meta.height - side) / 2);

const square = () =>
  sharp(SRC)
    .rotate() // honor EXIF orientation (no-op for this source, orientation=1)
    .extract({ left, top, width: side, height: side });

// Average color of the four edge strips -> maskable padding background.
async function sampleEdgeColor() {
  const t = 16;
  const strips = [
    { left, top, width: side, height: t },
    { left, top: top + side - t, width: side, height: t },
    { left, top, width: t, height: side },
    { left: left + side - t, top, width: t, height: side },
  ];
  const means = await Promise.all(
    strips.map((region) =>
      sharp(SRC)
        .rotate()
        .extract(region)
        .stats()
        .then((s) => s.channels.slice(0, 3).map((c) => c.mean)),
    ),
  );
  const [r, g, b] = [0, 1, 2].map((i) =>
    Math.round(means.reduce((sum, m) => sum + m[i], 0) / means.length),
  );
  return { r, g, b };
}

await square().resize(192, 192).png().toFile(OUT("public/icons/icon-192.png"));
await square().resize(512, 512).png().toFile(OUT("public/icons/icon-512.png"));
await square().resize(180, 180).png().toFile(OUT("public/apple-touch-icon.png"));

const bg = await sampleEdgeColor();
console.log("maskable background sampled from edge:", bg);
const PAD = 51; // ~10% of 512 per side; inner 410x410 stays in the safe zone
const inner = await square()
  .resize(512 - PAD * 2, 512 - PAD * 2)
  .png()
  .toBuffer();
await sharp({
  create: { width: 512, height: 512, channels: 3, background: bg },
})
  .composite([{ input: inner, left: PAD, top: PAD }])
  .png()
  .toFile(OUT("public/icons/maskable-512.png"));

console.log("done: icon-192, icon-512, apple-touch-icon, maskable-512");
