// check-window-chrome.test.mjs — tests for the pure half of the real-machine
// window-chrome check (specs/desktop E21; the half lives in
// window-chrome/lights.mjs): the BMP reader, the traffic-light finder and the
// pixel→CSS conversion. Fixtures are self-made bitmaps; no screenshot of a
// real desktop is used.

import test from 'node:test';
import assert from 'node:assert/strict';
import { findTrafficLights, lightsBoxInCss, parseBmp } from './window-chrome/lights.mjs';

/** A 24-bit bottom-up BMP from rows given top-first as [r, g, b] triples. */
function bmpOf(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const dataOffset = 54;
  const buffer = Buffer.alloc(dataOffset + rowSize * height);
  buffer.write('BM', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length, 2);
  buffer.writeUInt32LE(dataOffset, 10);
  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(0, 30);
  rows.forEach((row, y) => {
    const storedRow = height - 1 - y;
    row.forEach(([r, g, b], x) => {
      const offset = dataOffset + storedRow * rowSize + x * 3;
      buffer[offset] = b;
      buffer[offset + 1] = g;
      buffer[offset + 2] = r;
    });
  });
  return buffer;
}

/** A 32-bit top-down BMP with BI_BITFIELDS masks (the shape `sips` writes). */
function bmpV5Of(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const headerSize = 124;
  const dataOffset = 14 + headerSize;
  const rowSize = width * 4;
  const buffer = Buffer.alloc(dataOffset + rowSize * height);
  buffer.write('BM', 0, 'ascii');
  buffer.writeUInt32LE(buffer.length, 2);
  buffer.writeUInt32LE(dataOffset, 10);
  buffer.writeUInt32LE(headerSize, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(-height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(32, 28);
  buffer.writeUInt32LE(3, 30);
  // R, G, B masks at the end of the 40-byte core header.
  buffer.writeUInt32LE(0x00ff0000, 54);
  buffer.writeUInt32LE(0x0000ff00, 58);
  buffer.writeUInt32LE(0x000000ff, 62);
  rows.forEach((row, y) => {
    row.forEach(([r, g, b], x) => {
      const offset = dataOffset + y * rowSize + x * 4;
      buffer[offset] = b;
      buffer[offset + 1] = g;
      buffer[offset + 2] = r;
      buffer[offset + 3] = 0xff;
    });
  });
  return buffer;
}

/** A synthetic bitmap: `discs` are { cx, cy, r, rgb } filled circles on white, later ones on top. */
function bitmapOf(width, height, discs) {
  return {
    width,
    height,
    pixel(x, y) {
      let colour = [255, 255, 255];
      for (const disc of discs) {
        if ((x - disc.cx) ** 2 + (y - disc.cy) ** 2 <= disc.r ** 2) colour = disc.rgb;
      }
      return colour;
    },
  };
}

test('parseBmp reads 24-bit pixels in top-first coordinates', () => {
  const bitmap = parseBmp(bmpOf([
    [[255, 0, 0], [0, 255, 0]],
    [[0, 0, 255], [255, 255, 255]],
  ]));
  assert.equal(bitmap.width, 2);
  assert.equal(bitmap.height, 2);
  assert.deepEqual(bitmap.pixel(0, 0), [255, 0, 0]);
  assert.deepEqual(bitmap.pixel(1, 0), [0, 255, 0]);
  assert.deepEqual(bitmap.pixel(0, 1), [0, 0, 255]);
  assert.deepEqual(bitmap.pixel(9, 9), null);
});

test('parseBmp reads a 32-bit top-down BMP with BI_BITFIELDS masks', () => {
  const bitmap = parseBmp(bmpV5Of([
    [[255, 95, 87], [1, 2, 3]],
    [[40, 200, 64], [254, 188, 46]],
  ]));
  assert.equal(bitmap.width, 2);
  assert.equal(bitmap.height, 2);
  assert.deepEqual(bitmap.pixel(0, 0), [255, 95, 87]);
  assert.deepEqual(bitmap.pixel(1, 0), [1, 2, 3]);
  assert.deepEqual(bitmap.pixel(0, 1), [40, 200, 64]);
  assert.deepEqual(bitmap.pixel(1, 1), [254, 188, 46]);
});

test('parseBmp rejects compressed or 16-bit files', () => {
  const buffer = bmpOf([[[0, 0, 0]]]);
  buffer.writeUInt16LE(16, 28);
  assert.throws(() => parseBmp(buffer), /unsupported BMP/);
  assert.throws(() => parseBmp(Buffer.from('not a bmp')), /not a BMP file/);
});

/** Three 14 px lights (the nominal diameter at 1 px per point) at a 22 px pitch. */
const LIGHT_DISCS = [
  { cx: 20, cy: 20, r: 7, rgb: [255, 95, 87] },
  { cx: 42, cy: 20, r: 7, rgb: [254, 188, 46] },
  { cx: 64, cy: 20, r: 7, rgb: [40, 200, 64] },
];

test('findTrafficLights returns the union box of the three lights', () => {
  const found = findTrafficLights(bitmapOf(90, 40, LIGHT_DISCS), 1);
  assert.notEqual(found.union, null);
  assert.equal(found.boxes.length, 3);
  // Each disc spans cx-7..cx+7; the union is the outer discs' extent.
  assert.deepEqual(found.union, [13, 13, 71, 27]);
});

test('findTrafficLights accepts the colours of newer macOS releases', () => {
  // Sampled on one newer release: a red close light, a pure yellow minimise,
  // a pure green zoom — none of them the classic reference colours.
  const newer = [
    { cx: 20, cy: 20, r: 7, rgb: [244, 81, 68] },
    { cx: 42, cy: 20, r: 7, rgb: [252, 180, 0] },
    { cx: 64, cy: 20, r: 7, rgb: [0, 189, 0] },
  ];
  assert.notEqual(findTrafficLights(bitmapOf(90, 40, newer), 1).union, null);
});

test('findTrafficLights never lets a larger same-hue disc stand in for a light', () => {
  // The app's 24 px orange dot shares the yellow light's hue class but is
  // not light-sized. With the dot away from the lights the yellow light is
  // still the light-sized blob; merged with the light (dot drawn on top)
  // there is no light-sized yellow blob and the union is null — never a box
  // that would make a violation pass.
  const dotAside = [...LIGHT_DISCS, { cx: 85, cy: 10, r: 12, rgb: [233, 163, 20] }];
  assert.deepEqual(findTrafficLights(bitmapOf(120, 40, dotAside), 1).union, [13, 13, 71, 27]);
  const dotOnTop = [
    { cx: 42, cy: 20, r: 7, rgb: [254, 188, 46] },
    { cx: 42, cy: 22, r: 12, rgb: [233, 163, 20] },
    LIGHT_DISCS[0],
    LIGHT_DISCS[2],
  ];
  assert.equal(findTrafficLights(bitmapOf(120, 40, dotOnTop), 1).union, null);
});

test('findTrafficLights reports no union when a light is missing', () => {
  assert.equal(findTrafficLights(bitmapOf(90, 40, LIGHT_DISCS.slice(0, 2)), 1).union, null);
});

test('lightsBoxInCss converts a pixel box through scale and zoom', () => {
  // 440 px for 220 pt at 2×, window zoom 1: px 16..87 → CSS 8..44 (inclusive end + 1).
  const box = lightsBoxInCss([16, 20, 87, 47], 440, { width: 1280, height: 800 }, 1280);
  assert.deepEqual(box, { x: 8, y: 10, width: 36, height: 14 });
  // Same pixels at 125 % window zoom: innerWidth 1024 for an outer width of 1280.
  const zoomed = lightsBoxInCss([16, 20, 87, 47], 440, { width: 1280, height: 800 }, 1024);
  assert.deepEqual(zoomed, { x: 6.4, y: 8, width: 28.8, height: 11.2 });
});
