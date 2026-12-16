"use strict";
// Pure helpers for camera-based automatic calibration (no DOM / Web Serial).
const AutoCal = (() => {
  const GRID_SIZE = 81, GRID_STEP = 0.01;
  const MIN_LIMIT = 0.4;

  function quantize(value, step = 0.02) {
    if (!Number.isFinite(value)) throw Error("数值无效");
    return Math.round(value / step) * step;
  }

  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);
    for (let col = 0; col < n; ++col) {
      let pivot = col;
      for (let r = col + 1; r < n; ++r)
        if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
      if (Math.abs(M[pivot][col]) < 1e-12) throw Error("参考点共线或重合，无法计算映射");
      [M[col], M[pivot]] = [M[pivot], M[col]];
      const d = M[col][col];
      for (let c = col; c <= n; ++c) M[col][c] /= d;
      for (let r = 0; r < n; ++r) {
        if (r === col) continue;
        const f = M[r][col];
        if (!f) continue;
        for (let c = col; c <= n; ++c) M[r][c] -= f * M[col][c];
      }
    }
    return M.map(row => row[n]);
  }

  function invert3(m) {
    const [a, b, c, d, e, f, g, h, i] = m;
    const A = e * i - f * h, B = c * h - b * i, C = b * f - c * e;
    const det = a * A + d * B + g * C;
    if (Math.abs(det) < 1e-12) throw Error("映射矩阵不可逆");
    return [
      A / det, B / det, C / det,
      (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
      (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
    ];
  }

  // pairs: [{px, py, x, y}] 像素坐标 -> 工作平面 mm 坐标（至少 4 点，支持最小二乘）。
  function fitCalibration(pairs) {
    if (!pairs || pairs.length < 4) throw Error("至少需要 4 个参考点");
    const A = Array.from({ length: 8 }, () => Array(8).fill(0));
    const b = Array(8).fill(0);
    for (const p of pairs) {
      if (![p.px, p.py, p.x, p.y].every(Number.isFinite)) throw Error("参考点坐标无效");
      const rows = [
        [[p.px, p.py, 1, 0, 0, 0, -p.x * p.px, -p.x * p.py], p.x],
        [[0, 0, 0, p.px, p.py, 1, -p.y * p.px, -p.y * p.py], p.y],
      ];
      for (const [row, target] of rows) {
        for (let r = 0; r < 8; ++r) {
          b[r] += row[r] * target;
          for (let c = 0; c < 8; ++c) A[r][c] += row[r] * row[c];
        }
      }
    }
    const h = solveLinear(A, b);
    const H = [...h, 1];
    const inv = invert3(H);
    let maxError = 0;
    for (const p of pairs) {
      const w = applyH(H, p.px, p.py);
      maxError = Math.max(maxError, Math.hypot(w.x - p.x, w.y - p.y));
    }
    return { H, inv, maxError };
  }

  function applyH(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    if (Math.abs(w) < 1e-12) throw Error("坐标超出映射范围");
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  }

  function brightness(data, offset, channel) {
    const r = data[offset], g = data[offset + 1], b = data[offset + 2];
    if (channel === "r") return r;
    if (channel === "g") return g;
    if (channel === "b") return b;
    return Math.max(r, g, b);
  }

  // 求亮斑质心（连续图像坐标，像素中心为 +0.5）。
  function centroid(imageData, { threshold = 240, channel = "max" } = {}) {
    const { data, width, height } = imageData;
    let sumW = 0, sumX = 0, sumY = 0, count = 0, peak = 0;
    for (let y = 0; y < height; ++y) {
      for (let x = 0; x < width; ++x) {
        const v = brightness(data, (y * width + x) * 4, channel);
        if (v > peak) peak = v;
        if (v < threshold) continue;
        const w = v - threshold + 1;
        sumW += w;
        sumX += (x + 0.5) * w;
        sumY += (y + 0.5) * w;
        ++count;
      }
    }
    if (!count) return null;
    return { x: sumX / sumW, y: sumY / sumW, count, peak };
  }

  // 由起始光斑像素和 X/Y 两个方向每毫米像素位移建立线性映射。
  function makeLinearMap({ originPx, originWorld, pxPerMmX, pxPerMmY }) {
    const vals=[originPx?.x,originPx?.y,originWorld?.x,originWorld?.y,
      pxPerMmX?.x,pxPerMmX?.y,pxPerMmY?.x,pxPerMmY?.y];
    if(!vals.every(Number.isFinite)) throw Error("探测映射数据无效");
    const M=[pxPerMmX.x,pxPerMmY.x,pxPerMmX.y,pxPerMmY.y];
    const det=M[0]*M[3]-M[1]*M[2];
    if(Math.abs(det)<1e-9) throw Error("探测方向共线或位移过小，无法建立映射");
    const Minv=[M[3]/det,-M[1]/det,-M[2]/det,M[0]/det];
    const H=[
      Minv[0], Minv[1], originWorld.x - Minv[0]*originPx.x - Minv[1]*originPx.y,
      Minv[2], Minv[3], originWorld.y - Minv[2]*originPx.x - Minv[3]*originPx.y,
      0, 0, 1,
    ];
    const inv=[
      M[0], M[1], originPx.x - M[0]*originWorld.x - M[1]*originWorld.y,
      M[2], M[3], originPx.y - M[2]*originWorld.x - M[3]*originWorld.y,
      0, 0, 1,
    ];
    return {H, inv, M, Minv, originPx, originWorld, pxPerMmX, pxPerMmY};
  }

  // 用 N×N 个采样节点构造 81×81 校正表；测量矩形外保持 0。
  function buildTable({ samples, count, deviceCx = 0, deviceCy = 0, z }) {
    if (!Number.isFinite(z) || z <= 0) throw Error("Z 必须大于零");
    if (!Number.isInteger(count) || count < 2 || samples?.length !== count)
      throw Error("采样网格尺寸无效");
    const du = Array.from({ length: count }, () => Array(count).fill(0));
    const dv = Array.from({ length: count }, () => Array(count).fill(0));
    const u = Array.from({ length: count }, () => Array(count).fill(0));
    const v = Array.from({ length: count }, () => Array(count).fill(0));
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let r = 0; r < count; ++r) {
      if (samples[r]?.length !== count) throw Error("采样网格不完整");
      for (let c = 0; c < count; ++c) {
        const s = samples[r][c];
        if (!s || !Number.isFinite(s.targetX) || !Number.isFinite(s.targetY) ||
            !Number.isFinite(s.deltaU) || !Number.isFinite(s.deltaV))
          throw Error("采样数据不完整");
        u[r][c] = (s.targetX - deviceCx) / z;
        v[r][c] = (s.targetY - deviceCy) / z;
        du[r][c] = s.deltaU;
        dv[r][c] = s.deltaV;
        minU = Math.min(minU, u[r][c]); maxU = Math.max(maxU, u[r][c]);
        minV = Math.min(minV, v[r][c]); maxV = Math.max(maxV, v[r][c]);
      }
    }
    if (!(maxU > minU) || !(maxV > minV)) throw Error("采样网格范围无效");
    const stepU = (maxU - minU) / (count - 1);
    const stepV = (maxV - minV) / (count - 1);
    for (let r = 0; r < count; ++r) {
      for (let c = 0; c < count; ++c) {
        if (Math.abs(u[r][c] - (minU + c * stepU)) > stepU * 0.02 + 1e-6 ||
            Math.abs(v[r][c] - (minV + r * stepV)) > stepV * 0.02 + 1e-6)
          throw Error("采样点需按行列均匀递增排列");
      }
    }
    const bytes = new Uint8Array(GRID_SIZE * GRID_SIZE * 4);
    const view = new DataView(bytes.buffer);
    let maxAbs = 0;
    for (let row = 0; row < GRID_SIZE; ++row) {
      const vv = (row - 40) * GRID_STEP;
      for (let col = 0; col < GRID_SIZE; ++col) {
        const uu = (col - 40) * GRID_STEP;
        let valU = 0, valV = 0, inside = false;
        if (uu >= minU - 1e-9 && uu <= maxU + 1e-9 &&
            vv >= minV - 1e-9 && vv <= maxV + 1e-9) {
          const fx = Math.max(0, Math.min(count - 1, (uu - minU) / stepU));
          const fy = Math.max(0, Math.min(count - 1, (vv - minV) / stepV));
          const c0 = Math.min(Math.floor(fx), count - 2);
          const r0 = Math.min(Math.floor(fy), count - 2);
          const tx = fx - c0, ty = fy - r0;
          const bilinear = (arr) =>
            arr[r0][c0] * (1 - tx) * (1 - ty) +
            arr[r0][c0 + 1] * tx * (1 - ty) +
            arr[r0 + 1][c0] * (1 - tx) * ty +
            arr[r0 + 1][c0 + 1] * tx * ty;
          valU = Math.round(bilinear(du));
          valV = Math.round(bilinear(dv));
          inside = true;
        }
        if (Math.abs(valU) > 32767 || Math.abs(valV) > 32767)
          throw Error("补偿量超出 int16 范围");
        if (inside) maxAbs = Math.max(maxAbs, Math.abs(valU), Math.abs(valV));
        const index = (row * GRID_SIZE + col) * 4;
        view.setInt16(index, valU, true);
        view.setInt16(index + 2, valV, true);
      }
    }
    return { bytes, maxAbs, bounds: { minU, maxU, minV, maxV } };
  }

  function tableToCsv(bytes, header = true) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rows = header ? ["du,dv"] : [];
    for (let i = 0; i < GRID_SIZE * GRID_SIZE; ++i)
      rows.push(view.getInt16(i * 4, true) + "," + view.getInt16(i * 4 + 2, true));
    return rows.join("\r\n") + "\r\n";
  }

  return {
    GRID_SIZE, GRID_STEP, MIN_LIMIT,
    quantize, fitCalibration, makeLinearMap, applyH, centroid, buildTable, tableToCsv,
  };
})();
if (typeof module !== "undefined") module.exports = AutoCal;
