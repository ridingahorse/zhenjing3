const assert = require("node:assert/strict");
const AutoCal = require("../host/autocal.js");

// Homography pixel -> mm fit from synthetic correspondences.
const known = [0.1, 0.01, -12, -0.01, -0.1, 35, 1e-6, -2e-6, 1];
const pairs = [[100, 120], [900, 130], [880, 700], [110, 690], [500, 400]].map(([px, py]) => ({
  px, py, ...AutoCal.applyH(known, px, py),
}));
const cal = AutoCal.fitCalibration(pairs);
for (const [px, py] of [[0, 0], [640, 480], [1279, 719]]) {
  const expected = AutoCal.applyH(known, px, py);
  const got = AutoCal.applyH(cal.H, px, py);
  assert.ok(Math.abs(got.x - expected.x) < 1e-6 && Math.abs(got.y - expected.y) < 1e-6);
  const back = AutoCal.applyH(cal.inv, got.x, got.y);
  assert.ok(Math.abs(back.x - px) < 1e-6 && Math.abs(back.y - py) < 1e-6);
}
assert.ok(cal.maxError < 1e-6);
assert.throws(() => AutoCal.fitCalibration(pairs.slice(0, 3)), /4/);
assert.throws(() => AutoCal.fitCalibration([[0, 0], [1, 1], [2, 2], [3, 3]].map(([px, py]) => ({ px, py, x: px, y: py }))), /共线|不可逆/);

// Linear probe-based pixel/command-mm mapping (handles rotation, mirror and scale).
const lin = AutoCal.makeLinearMap({
  originPx: {x: 100, y: 200},
  originWorld: {x: -10, y: 5},
  pxPerMmX: {x: 2, y: 0.5},
  pxPerMmY: {x: -0.3, y: 1.5},
});
for (const [wx, wy] of [[-10,5],[0,0],[150,-120],[-55,80]]) {
  const p = AutoCal.applyH(lin.inv, wx, wy);
  const back = AutoCal.applyH(lin.H, p.x, p.y);
  assert.ok(Math.abs(back.x - wx) < 1e-9 && Math.abs(back.y - wy) < 1e-9);
}
assert.throws(() => AutoCal.makeLinearMap({originPx:{x:0,y:0},originWorld:{x:0,y:0},
  pxPerMmX:{x:1,y:1},pxPerMmY:{x:2,y:2}}), /共线/);

// Bright-spot centroid.
const width = 120, height = 80;
const img = new Uint8ClampedArray(width * height * 4);
for (let y = 39; y <= 41; ++y) for (let x = 59; x <= 61; ++x) {
  const off = (y * width + x) * 4;
  img[off] = img[off + 1] = img[off + 2] = 255; img[off + 3] = 255;
}
const c = AutoCal.centroid({ data: img, width, height }, { threshold: 240, channel: "max" });
assert.ok(c && Math.abs(c.x - 60.5) < 1e-9 && Math.abs(c.y - 40.5) < 1e-9 && c.count === 9 && c.peak === 255);
assert.equal(AutoCal.centroid({ data: img, width, height }, { threshold: 256, channel: "max" }), null);

// Build 81x81 grid from a 7x7 sample grid with a linear deviation surface.
const N = 7, step = 50, z = 1000;
const samples = [];
for (let r = 0; r < N; ++r) {
  const row = [];
  for (let c = 0; c < N; ++c) {
    const targetX = (c - 3) * step, targetY = (r - 3) * step;
    const u = targetX / z, v = targetY / z;
    row.push({
      targetX, targetY,
      deltaU: Math.round(1000 * u + 500),
      deltaV: Math.round(-2000 * v + 100),
    });
  }
  samples.push(row);
}
const table = AutoCal.buildTable({ samples, count: N, deviceCx: 0, deviceCy: 0, z });
assert.equal(table.bytes.length, 81 * 81 * 4);
const view = new DataView(table.bytes.buffer);
const at = (u, v) => {
  const i = Math.round(u / 0.01 + 40), j = Math.round(v / 0.01 + 40);
  return [view.getInt16((j * 81 + i) * 4, true), view.getInt16((j * 81 + i) * 4 + 2, true)];
};
assert.deepEqual(at(0, 0), [500, 100]);
assert.deepEqual(at(0.05, 0), [550, 100]);
assert.deepEqual(at(0.05, -0.10), [550, 300]);
assert.deepEqual(at(0.3, 0), [0, 0]);       // outside measured +-0.15 range
assert.deepEqual(at(0, 0.2), [0, 0]);
assert.equal(table.maxAbs, 650);

// CSV export has header + 6561 rows.
const csv = AutoCal.tableToCsv(table.bytes).trim().split(/\r?\n/);
assert.equal(csv.length, 6562);
assert.equal(csv[0], "du,dv");
assert.equal(csv[1], "0,0");

assert.ok(Math.abs(AutoCal.quantize(10.013) - 10.02) < 1e-9);
assert.equal(AutoCal.quantize(-1.01), -1.0);
console.log("PASS autocal homography, centroid, 7x7 -> 81x81 table and CSV");
