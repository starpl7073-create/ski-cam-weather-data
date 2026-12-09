// Minimal GRIB2 reader for ECMWF open data: regular lat/lon grids (template 3.0) packed with
// simple packing (5.0) or CCSDS/AEC (5.42, the ECMWF default). No dependencies.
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
  const i = Math.round((((lon - g.lo1) % 360) + 360) % 360 / g.di);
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

// Values (physical units) at the given [lat, lon] points, nearest grid point.
export function valuesAt(message, points) {
  const g = typeof message.npts === 'number' ? message : parseMessage(message);
  const located = points.map(([lat, lon]) => gridIndex(g, lat, lon));
  if (g.nbits === 0) return located.map(p => ({ ...p, value: g.R / 10 ** g.D }));
  const count = Math.max(...located.map(p => p.index)) + 1;
  const raw = g.packing === 42 ? decodeAec(g.data, g.nbits, g.J, g.rsi, g.flags, count) : decodeSimple(g.data, g.nbits, count);
  return located.map(p => ({ ...p, value: (g.R + raw[p.index] * 2 ** g.E) / 10 ** g.D }));
}
