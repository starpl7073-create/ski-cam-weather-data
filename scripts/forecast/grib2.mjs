// Minimal GRIB2 reader for ECMWF and NOAA GFS open data: regular lat/lon grids (template 3.0) packed with
// simple packing (5.0), CCSDS/AEC (5.42, the ECMWF default) or complex packing with spatial differencing (5.2/5.3, GFS). No dependencies.
// Only the samples up to the highest requested grid index are decoded, so a point over Japan
// costs about a third of a global field.

export function parseMessage(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (String.fromCharCode(...buf.subarray(0, 4)) !== 'GRIB' || buf[7] !== 2) throw new Error('Not a GRIB2 message');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sm16 = o => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
  const sm32 = o => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };
  const g = { bytes: buf };
  let o = 16;
  while (o + 5 <= buf.length) {
    if (buf[o] === 0x37 && buf[o + 1] === 0x37 && buf[o + 2] === 0x37 && buf[o + 3] === 0x37) break;
    const len = dv.getUint32(o), section = buf[o + 4];
    if (!len) break;
    if (section === 3) {
      g.gridTemplate = dv.getUint16(o + 12);
      if (g.gridTemplate !== 0) throw new Error('Unsupported grid template ' + g.gridTemplate);
      g.ni = dv.getUint32(o + 30); g.nj = dv.getUint32(o + 34);
      g.la1 = sm32(o + 46) / 1e6; g.lo1 = sm32(o + 50) / 1e6;
      g.la2 = sm32(o + 55) / 1e6; g.lo2 = sm32(o + 59) / 1e6;
      g.di = dv.getUint32(o + 63) / 1e6; g.dj = dv.getUint32(o + 67) / 1e6;
      g.scan = buf[o + 71];
      if (g.scan !== 0) throw new Error('Unsupported scanning mode ' + g.scan);
    } else if (section === 5) {
      g.npts = dv.getUint32(o + 5); g.packing = dv.getUint16(o + 9);
      g.R = dv.getFloat32(o + 11); g.E = sm16(o + 15); g.D = sm16(o + 17); g.nbits = buf[o + 19];
      if (g.packing === 42) { g.flags = buf[o + 21]; g.J = buf[o + 22]; g.rsi = dv.getUint16(o + 23); }
      else if (g.packing === 2 || g.packing === 3) {
        // complex packing (5.2) and complex packing with spatial differencing (5.3): NOAA GFS default
        g.missingMode = buf[o + 22];
        g.ng = dv.getUint32(o + 31); g.refWidth = buf[o + 35]; g.widthBits = buf[o + 36];
        g.refLength = dv.getUint32(o + 37); g.lengthIncrement = buf[o + 41]; g.lastLength = dv.getUint32(o + 42);
        g.lengthBits = buf[o + 46];
        if (g.packing === 3) { g.order = buf[o + 47]; g.extraOctets = buf[o + 48]; }
        if (g.missingMode !== 0) throw new Error('Missing-value management is not supported');
      }
      else if (g.packing !== 0) throw new Error('Unsupported packing ' + g.packing);
    } else if (section === 6) {
      g.bitmap = buf[o + 5];
      if (g.bitmap !== 255) throw new Error('Bitmaps are not supported');
    } else if (section === 7) {
      g.data = buf.subarray(o + 5, o + len);
    }
    o += len;
  }
  if (!g.data || g.ni === undefined || g.npts === undefined) throw new Error('Incomplete GRIB2 message');
  return g;
}

export function gridIndex(g, lat, lon) {
  const j = Math.round((g.la1 - lat) / g.dj);
  let i = Math.round((((lon - g.lo1) % 360) + 360) % 360 / g.di);
  if (i === g.ni && Math.abs(g.ni * g.di - 360) < 1e-6) i = 0; // global grid: just short of 360° is 0°
  if (j < 0 || j >= g.nj || i < 0 || i >= g.ni) throw new Error('Point outside the grid');
  return { index: j * g.ni + i, lat: g.la1 - j * g.dj, lon: ((g.lo1 + i * g.di + 540) % 360) - 180 };
}

// CCSDS 121.0-B adaptive entropy decoder compatible with libaec (preprocessing, zero blocks,
// second extension, split, uncompressed). Returns the first `count` raw samples.
export function decodeAec(data, nbits, J, rsi, flags, count) {
  const PRE = flags & 8, PAD = flags & 32, RESTRICTED = flags & 16;
  const total = data.length * 8;
  let pos = 0;
  const bit = () => {
    if (pos >= total) throw new Error('AEC stream ended early');
    const v = (data[pos >> 3] >> (7 - (pos & 7))) & 1; pos++; return v;
  };
  const bits = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bit(); return v; };
  const fs = () => { let z = 0; while (!bit()) z++; return z; };
  const idLen = nbits > 16 ? 5 : nbits > 8 ? 4 : RESTRICTED && nbits <= 4 ? (nbits <= 2 ? 1 : 2) : 3;
  const uncompressed = (1 << idLen) - 1, xmax = 2 ** nbits - 1;
  const out = new Float64Array(count);
  let n = 0;
  while (n < count) {
    const rsiBuf = [];
    let block = 0;
    while (block < rsi && n + rsiBuf.length < count + J) {
      const ref = PRE && block === 0;
      const id = bits(idLen);
      if (id === 0) {
        const secondExtension = bit();
        const reference = ref ? bits(nbits) : null;
        if (secondExtension) {
          if (ref) rsiBuf.push(reference);
          let i = ref ? 1 : 0;
          while (i < J) {
            const m = fs();
            const beta = Math.floor((Math.sqrt(8 * m + 1) - 1) / 2);
            const d1 = m - beta * (beta + 1) / 2;
            if (i % 2 === 0) { rsiBuf.push(beta - d1); i++; }
            rsiBuf.push(d1); i++;
          }
          block++;
        } else {
          let zeroBlocks = fs() + 1;
          if (zeroBlocks === 5) zeroBlocks = Math.min(rsi - block, 64 - (block % 64));
          else if (zeroBlocks > 5) zeroBlocks--;
          if (ref) rsiBuf.push(reference);
          for (let k = zeroBlocks * J - (ref ? 1 : 0); k > 0; k--) rsiBuf.push(0);
          block += zeroBlocks;
        }
      } else if (id === uncompressed) {
        for (let k = 0; k < J; k++) rsiBuf.push(bits(nbits));
        block++;
      } else {
        const k = id - 1, m = J - (ref ? 1 : 0);
        if (ref) rsiBuf.push(bits(nbits));
        const high = new Array(m);
        for (let i = 0; i < m; i++) high[i] = fs();
        for (let i = 0; i < m; i++) rsiBuf.push(high[i] * 2 ** k + (k ? bits(k) : 0));
        block++;
      }
    }
    if (PAD && (pos & 7)) pos += 8 - (pos & 7);
    let last = 0;
    for (let i = 0; i < rsiBuf.length && n < count; i++) {
      let x = rsiBuf[i];
      if (PRE) {
        if (i === 0) last = x;
        else {
          const theta = Math.min(last, xmax - last);
          x = x <= 2 * theta ? (x & 1 ? last - ((x + 1) >> 1) : last + (x >> 1)) : theta === last ? x : xmax - x;
          last = x;
        }
      }
      out[n++] = x;
    }
    if (block < rsi && n < count) break;
  }
  if (n < count) throw new Error('AEC stream ended early');
  return out;
}

function decodeSimple(data, nbits, count) {
  const out = new Float64Array(count);
  let pos = 0;
  for (let n = 0; n < count; n++) {
    let v = 0;
    for (let b = 0; b < nbits; b++, pos++) v = v * 2 + ((data[pos >> 3] >> (7 - (pos & 7))) & 1);
    out[n] = v;
  }
  return out;
}

// Complex packing (GRIB2 5.2 / 5.3). Returns the unscaled integers for the whole field.
export function decodeComplex(g) {
  const data = g.data, n = g.npts;
  let pos = 0;
  const bits = nb => { let v = 0; for (let b = 0; b < nb; b++, pos++) v = v * 2 + ((data[pos >> 3] >> (7 - (pos & 7))) & 1); return v; };
  const align = () => { if (pos & 7) pos += 8 - (pos & 7); };
  const signed = nb => { const v = bits(nb), top = 2 ** (nb - 1); return v >= top ? -(v - top) : v; };
  const first = [];
  let minsd = 0;
  if (g.packing === 3 && g.order > 0) {
    const nb = g.extraOctets * 8;
    for (let k = 0; k < g.order; k++) first.push(signed(nb));
    minsd = signed(nb);
  }
  const refs = new Array(g.ng);
  for (let k = 0; k < g.ng; k++) refs[k] = bits(g.nbits);
  align();
  const widths = new Array(g.ng);
  for (let k = 0; k < g.ng; k++) widths[k] = g.refWidth + bits(g.widthBits);
  align();
  const lengths = new Array(g.ng);
  for (let k = 0; k < g.ng; k++) lengths[k] = g.refLength + bits(g.lengthBits) * g.lengthIncrement;
  if (g.ng) lengths[g.ng - 1] = g.lastLength;
  align();
  const out = new Float64Array(n);
  let m = 0;
  for (let k = 0; k < g.ng && m < n; k++) {
    const w = widths[k], L = lengths[k], ref = refs[k];
    if (w === 0) { for (let i = 0; i < L && m < n; i++) out[m++] = ref; }
    else for (let i = 0; i < L && m < n; i++) out[m++] = ref + bits(w);
  }
  if (m !== n) throw new Error(`complex packing: ${m} of ${n} values`);
  if (g.packing === 3 && g.order === 1) {
    out[0] = first[0];
    for (let i = 1; i < n; i++) out[i] = out[i] + minsd + out[i - 1];
  } else if (g.packing === 3 && g.order === 2) {
    out[0] = first[0]; out[1] = first[1];
    for (let i = 2; i < n; i++) out[i] = out[i] + minsd + 2 * out[i - 1] - out[i - 2];
  }
  return out;
}

// The four grid points around [lat, lon] with bilinear weights (a point on a grid node gets that node alone).
export function cornersOf(g, lat, lon) {
  const y = (g.la1 - lat) / g.dj, x = ((((lon - g.lo1) % 360) + 360) % 360) / g.di;
  const j0 = Math.floor(y + 1e-9), i0 = Math.floor(x + 1e-9);
  const fy = Math.max(0, y - j0), fx = Math.max(0, x - i0);
  const global = Math.abs(g.ni * g.di - 360) < 1e-6;
  const out = [];
  for (const [dj, di, w] of [[0, 0, (1 - fy) * (1 - fx)], [0, 1, (1 - fy) * fx], [1, 0, fy * (1 - fx)], [1, 1, fy * fx]]) {
    if (w < 1e-9) continue;
    const j = j0 + dj; let i = i0 + di;
    if (global) i = ((i % g.ni) + g.ni) % g.ni;
    if (j < 0 || j >= g.nj || i < 0 || i >= g.ni) throw new Error('Point outside the grid');
    out.push({ index: j * g.ni + i, w });
  }
  return out;
}

// Values (physical units) at the given [lat, lon] points, interpolated from the four grid points around
// each one (bilinear). With the nearest point only, two resorts 1.5 km apart could fall in different 0.1°
// cells and get forecasts 40 % apart (Alpensia and Yongpyong, Dec 14). `lat`/`lon` stay the nearest node.
export function valuesAt(message, points, { method = 'bilinear' } = {}) {
  const g = typeof message.npts === 'number' ? message : parseMessage(message);
  const located = points.map(([lat, lon]) => ({ ...gridIndex(g, lat, lon),
    corners: method === 'nearest' ? null : cornersOf(g, lat, lon) }));
  if (g.nbits === 0) return located.map(({ corners, ...p }) => ({ ...p, value: g.R / 10 ** g.D }));
  const count = Math.max(...located.map(p => Math.max(p.index, ...(p.corners || []).map(c => c.index)))) + 1;
  const raw = g.packing === 42 ? decodeAec(g.data, g.nbits, g.J, g.rsi, g.flags, count)
    : g.packing === 2 || g.packing === 3 ? decodeComplex(g) : decodeSimple(g.data, g.nbits, count);
  const phys = k => (g.R + raw[k] * 2 ** g.E) / 10 ** g.D;
  return located.map(({ corners, ...p }) => ({ ...p,
    value: corners ? corners.reduce((a, c) => a + c.w * phys(c.index), 0) : phys(p.index) }));
}
