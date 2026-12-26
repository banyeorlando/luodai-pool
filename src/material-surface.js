// WebGL2 allocates immutable storage on first render. Late image loads can
// outgrow the placeholder even though the Three.js texture stays the same.
export function replaceTile(texture, image) {
  if (texture.image.width !== image.width || texture.image.height !== image.height) texture.dispose();
  texture.image = image;
  texture.needsUpdate = true;
}

function setNormal(pixels, index, nx, ny) {
  const scale = 127.5 / Math.hypot(nx, ny, 1);
  pixels[index] = 127.5 + nx * scale;
  pixels[index + 1] = 127.5 + ny * scale;
  pixels[index + 2] = 127.5 + scale;
  pixels[index + 3] = 255;
}

export function materialSurface(pixels, width, height, { relief, roughness, variation }) {
  const length = width * height;
  const luminance = new Float32Array(length);
  const field = new Float32Array(length);
  const normals = new Uint8ClampedArray(length * 4);
  const matte = new Uint8ClampedArray(length * 4);
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.012));
  const wrap = (x, y) => ((y + height) % height) * width + ((x + width) % width);
  for (let i = 0; i < length; i++) {
    const index = i * 4;
    luminance[i] = (0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]) / 255;
  }

  // Subtract broad color changes so surface slopes follow fibers and pores.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const nearby = (luminance[wrap(x - radius, y)] + luminance[wrap(x + radius, y)] +
        luminance[wrap(x, y - radius)] + luminance[wrap(x, y + radius)]) / 4;
      field[i] = luminance[i] - nearby;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const index = i * 4;
      const nx = relief * (field[wrap(x - 1, y)] - field[wrap(x + 1, y)]);
      // Canvas rows increase downwards while positive texture V points up.
      const ny = relief * (field[wrap(x, y + 1)] - field[wrap(x, y - 1)]);
      setNormal(normals, index, nx, ny);
      const groove = roughness - field[i] * variation * 5;
      matte[index] = matte[index + 1] = matte[index + 2] = groove * 255;
      matte[index + 3] = 255;
    }
  }
  return { normals, roughness: matte };
}

export function clothWeave() {
  const size = 256;
  const threads = 32;
  const tileMeters = 0.01728;
  const relief = 0.000034 * size / (2 * tileMeters);
  const height = new Float32Array(size * size);
  const normals = new Uint8ClampedArray(height.length * 4);
  const roughness = new Uint8ClampedArray(height.length * 4);
  const wrap = (x, y) => ((y + size) % size) * size + (x + size) % size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x * threads / size + 0.065 * Math.sin(y * 6 * Math.PI / size);
      const v = y * threads / size + 0.05 * Math.sin(x * 8 * Math.PI / size);
      const column = Math.floor(u);
      const row = Math.floor(v);
      const warp = Math.sin(Math.PI * (u - column)) * (0.77 + 0.23 * Math.cos(Math.PI * (column + v - 0.5)));
      const weft = Math.sin(Math.PI * (v - row)) * (0.77 - 0.23 * Math.cos(Math.PI * (row + u - 0.5)));
      height[y * size + x] = Math.max(warp, weft);
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const offset = i * 4;
      setNormal(normals, offset, relief * (height[wrap(x - 1, y)] - height[wrap(x + 1, y)]),
        relief * (height[wrap(x, y + 1)] - height[wrap(x, y - 1)]));
      const matte = (0.965 - height[i] * 0.098) * 255;
      roughness[offset] = roughness[offset + 1] = roughness[offset + 2] = matte;
      roughness[offset + 3] = 255;
    }
  }
  return { normals, roughness, size, tileMeters };
}
