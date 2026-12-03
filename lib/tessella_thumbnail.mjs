#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// Tessella covers: a tune's thumbnail drawn from its own music. The engine (melodee.wasm) plays the .tsp silently, the
// four track stems are measured in 64 time slices (loudness, note onsets, pitch, brightness), and the measures draw a
// mosaic: time runs clockwise round the circle, each track is a ring of diamond tiles (T1 inside .. T4 outside), a
// tile's size and glow are that track's loudness in that slice, its hue moves with the pitch, onsets light its edge.
// The melody's contour circles the centre; the beat ring outside counts the tempo. Same tune, same cover: nothing is
// random. The palette comes from the sound too: the hue from the tune's home note (its most heard pitch class, the 12
// round the colour wheel), how vivid and light from its brightness (spectral centroid) and loudness.
//
//   node lib/tessella_thumbnail.mjs tunes/iron-comet.tsp --out cover.svg
//   node lib/tessella_thumbnail.mjs --catalog            (every tune in tunes/tunes.json -> tunes/thumbs/)
//   import { analyzeTsp, coverSvg, bannerSvg } from "./tessella_thumbnail.mjs"   (bannerSvg: the wide one, thumbs/<id>-wide.svg)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SR = 44100, BLOCK = 128, SLICES = 32, NTRK = 4, ENGI_DRUM = 10;
const BRIGHT_LO = 80, BRIGHT_HI = 300;   /* (loudness-weighted log-mean frequency: the catalogue spans about this; bass-heavy) */

async function bootEngine(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const x = instance.exports;
  x._initialize(); x.web_nor_erase(); x.web_boot(); x.web_stems_enable(1);
  return x;
}

/** brightness of a frame: the loudness-weighted mean of log2(frequency) over 40 Hz .. 8 kHz (log-spaced bins), so
 *  it reads as a pitch-like "where the sound sits" rather than being pulled low by the bin spacing */
function centroid(frame) {
  const n = frame.length, bins = 72;
  let num = 0, den = 0;
  for (let b = 0; b < bins; b++) {
    const f = 40 * Math.pow(8000 / 40, b / (bins - 1)), w = 2 * Math.PI * f / SR;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); re += frame[i] * h * Math.cos(w * i); im += frame[i] * h * Math.sin(w * i); }
    const m = Math.hypot(re, im);
    num += Math.log2(f) * m; den += m;
  }
  return den > 1e-9 ? Math.pow(2, num / den) : 0;
}
/** pitch by YIN (de Cheveigné & Kawahara): the first lag whose cumulative-mean-normalised difference dips under
 *  0.15, refined to its local minimum; 55 Hz .. 1.4 kHz, as a MIDI note; null when not clearly pitched */
function pitch(frame) {
  const W = 1024, maxL = Math.min(Math.floor(SR / 55), frame.length - W), minL = Math.floor(SR / 1400);
  let e = 0; for (let i = 0; i < W; i++) e += frame[i] * frame[i];
  if (e / W < 1e-6 || maxL <= minL) return null;
  const d = new Float32Array(maxL + 1);
  let run = 0;
  for (let L = 1; L <= maxL; L++) {
    let q = 0; for (let i = 0; i < W; i++) { const v = frame[i] - frame[i + L]; q += v * v; }
    run += q; d[L] = run > 0 ? q * L / run : 1;
  }
  let L = minL;
  while (L <= maxL && d[L] >= 0.15) L++;
  if (L > maxL) return null;
  while (L + 1 <= maxL && d[L + 1] < d[L]) L++;
  const a = d[L - 1], b = d[L], c = L + 1 <= maxL ? d[L + 1] : b;      // (parabolic refinement)
  const shift = a + c - 2 * b !== 0 ? 0.5 * (a - c) / (a + c - 2 * b) : 0;
  return 69 + 12 * Math.log2(SR / (L + shift) / 440);
}

const GEN_MODES = [
  "STEP", "TURING", "EUCLID", "MARKOV", "MORPH", "ATLAS",
  "BOUNCE", "AWAKE", "POLY", "QUAD", "CONSTL", "SERIES",
  "CHORD", "ANSWER",
];
const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const SCALE_FULL = {
  CHR: "Chromatic", MAJ: "Major", MIN: "Minor", DOR: "Dorian", PHR: "Phrygian",
  LYD: "Lydian", MIX: "Mixolydian", LOC: "Locrian", PEN: "Major Pent", MPN: "Minor Pent",
  BLU: "Blues", HMN: "Harm Minor", MMN: "Mel Minor", WHO: "Whole Tone",
  HIR: "Hirajoshi", INS: "In-Sen", KUM: "Kumoi", PNT: "Pentatonic",
};

function readCStr(x, ptr) {
  if (!ptr) return "";
  const mem = new Uint8Array(x.memory.buffer);
  let end = ptr;
  while (end < mem.length && mem[end] !== 0 && end - ptr < 64) end++;
  return String.fromCharCode(...mem.subarray(ptr, end));
}

function readTxt(x, len) {
  if (!len || !x.web_txt_buf) return "";
  return new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.web_txt_buf(), len));
}

function readScaleLabel(x, drum) {
  if (!x.web_pid_count || !x.web_pid_name || !x.web_pid_id || !x.web_pid_get || !x.web_txt_buf) return "Chromatic";
  const tr = drum.findIndex((d) => !d);
  const track = tr >= 0 ? tr : 0;
  let rootId = -1, scaleId = -1;
  const count = x.web_pid_count();
  for (let i = 0; i < count && (rootId < 0 || scaleId < 0); i++) {
    const name = readTxt(x, x.web_pid_name(i));
    if (name === "ROOT") rootId = x.web_pid_id(i);
    else if (name === "SCALE") scaleId = x.web_pid_id(i);
  }
  if (rootId < 0 || scaleId < 0) return "Chromatic";
  const rVal = x.web_pid_get(rootId, track);
  const sVal = x.web_pid_get(scaleId, track);
  const root = ROOTS[((rVal % 12) + 12) % 12];
  const rawScale = x.web_pid_value_name ? readTxt(x, x.web_pid_value_name(scaleId, track, sVal)).trim() : "";
  const nice = SCALE_FULL[rawScale.toUpperCase()] || rawScale || "Chromatic";
  return nice === "Chromatic" ? "Chromatic" : `${root} ${nice}`;
}

/** play a .tsp and measure it: { bpm, seconds, drum[], engines[], generators[], scale, slices: [{ rms, cent, tracks: [{ rms, onsets, note }] }] } */
export async function analyzeTsp(tspBytes, { wasmBytes, maxSeconds = 48 } = {}) {
  const x = await bootEngine(wasmBytes || fs.readFileSync(path.join(ROOT, "engine/melodee.wasm")));
  new Uint8Array(x.memory.buffer, x.web_slot_buf(), tspBytes.length).set(tspBytes);
  if (x.web_slot_put(0, tspBytes.length)) throw new Error("not a song this engine reads");
  x.web_demo();                                                   // (slot A from the top; its SONG if it has rows)
  for (let i = 0; i < 4; i++) x.web_render(BLOCK);
  const bpm = x.web_pid_get ? x.web_pid_get(0x100, 0) : 120;
  const drum = [0, 1, 2, 3].map((t) => x.web_track_engine(t) === ENGI_DRUM);
  const engines = [0, 1, 2, 3].map((t) => (x.web_track_engine_name ? readCStr(x, x.web_track_engine_name(t)) : ""));
  const generators = [0, 1, 2, 3].map((t) => (x.web_test_mode ? (GEN_MODES[(x.web_test_mode(t) >>> 0) % GEN_MODES.length] || "STEP") : "STEP"));
  const scale = readScaleLabel(x, drum);
  // render until the SONG ends (plus a breath) or maxSeconds
  const master = [], stems = [[], [], [], []];
  let frames = 0, after = 0;
  while (frames < maxSeconds * SR) {
    x.web_render(BLOCK);
    const m = new Float32Array(x.memory.buffer, x.web_out_l(), BLOCK), r = new Float32Array(x.memory.buffer, x.web_out_r(), BLOCK);
    const mono = new Float32Array(BLOCK); for (let i = 0; i < BLOCK; i++) mono[i] = 0.5 * (m[i] + r[i]);
    master.push(mono);
    for (let t = 0; t < NTRK; t++) stems[t].push(new Float32Array(x.memory.buffer, x.web_out_stem(t), BLOCK).slice());
    frames += BLOCK;
    if (!x.web_playing() && (after += BLOCK) > 0.5 * SR) break;
  }
  const flat = (parts) => { const a = new Float32Array(parts.length * BLOCK); parts.forEach((p, i) => a.set(p, i * BLOCK)); return a; };
  const M = flat(master), S = stems.map(flat), N = M.length, sliceLen = Math.floor(N / SLICES);
  const rmsOf = (a, s, e) => { let q = 0; for (let i = s; i < e; i++) q += a[i] * a[i]; return Math.sqrt(q / Math.max(1, e - s)); };
  const slices = [];
  for (let k = 0; k < SLICES; k++) {
    const s = k * sliceLen, e = s + sliceLen, mid = s + (sliceLen >> 1);
    const frame = M.subarray(Math.max(0, mid - 1024), Math.max(0, mid - 1024) + 2048);
    const tracks = S.map((st, t) => {
      // onsets: 10 ms envelope rising past 1.8x its previous level
      let on = 0, prev = 0;
      for (let w = s; w + 441 <= e; w += 441) { const v = rmsOf(st, w, w + 441); if (v > 0.004 && v > prev * 1.8) on++; prev = v; }
      return { rms: rmsOf(st, s, e), onsets: on, note: drum[t] ? null : pitch(st.subarray(Math.max(0, mid - 1024), Math.max(0, mid - 1024) + 2048)) };
    });
    slices.push({ rms: rmsOf(M, s, e), cent: centroid(frame), tracks });
  }
  return { bpm, seconds: N / SR, drum, engines, generators, scale, slices };
}

// ------------------------------------------------------------------------------------------------- drawing
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hsl = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360 | 0},${s | 0}%,${l | 0}%,${+a.toFixed(3)})`;
const db = (v) => 20 * Math.log10(Math.max(v, 1e-6));

function hslToHex(h, s, l) {
  const hh = (((h % 360) + 360) % 360) / 60;
  const ss = clamp(s, 0, 100) / 100, ll = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs((hh % 2) - 1)), m = ll - c / 2;
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x]
    : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const hex = (v) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** what both drawings share: each track's loudness 0..1, the palette (home note hue, brightness), pitch range */
function look(f) {
  const sl = f.slices;
  // loudness of each track per slice, 0..1 against the tune's own loudest moment (so quiet tunes still fill)
  const peakDb = Math.max(...sl.flatMap((s) => s.tracks.map((t) => db(t.rms))));
  const level = (t) => clamp((db(t.rms) - (peakDb - 36)) / 36, 0, 1);
  // palette: the home note's hue (pitch classes weighted by loudness), lit by the sound's brightness
  const cents = sl.map((s) => s.cent).filter((c) => c > 0).sort((a, b) => a - b);
  const cent = cents.length ? cents[cents.length >> 1] : 800;
  const bright = clamp((Math.log2(cent) - Math.log2(BRIGHT_LO)) / (Math.log2(BRIGHT_HI) - Math.log2(BRIGHT_LO)), 0, 1);
  const pcs = new Array(12).fill(0);
  sl.forEach((s) => s.tracks.forEach((t) => { if (t.note !== null) pcs[((Math.round(t.note) % 12) + 12) % 12] += level(t) + 0.05; }));
  const home = pcs.indexOf(Math.max(...pcs));
  const H0 = pcs[home] > 0 ? home * 30 : 30;
  const trackHue = [H0 - 28, H0, H0 + 28, H0 + 160];
  const SAT = 55 + bright * 40, LIFT = bright * 12;
  const energy = clamp(sl.reduce((q, s) => q + level({ rms: s.rms }), 0) / sl.length * 1.4, 0, 1);
  const notes = sl.flatMap((s) => s.tracks.map((t) => t.note)).filter((n) => n !== null);
  const lo = notes.length ? Math.min(...notes) : 48, hi = notes.length ? Math.max(...notes) : 72;
  return { sl, level, bright, H0, trackHue, SAT, LIFT, energy, lo, hi };
}

/** card accent hex color derived deterministically from the tune's home note and brightness */
export function accentColor(f) {
  const { H0, SAT, LIFT } = look(f);
  return hslToHex(H0, clamp(SAT + 12, 68, 95), clamp(56 + LIFT * 0.6, 54, 68));
}

/** summary audibility & track activity stats from analyzeTsp() features */
export function audioStats(f) {
  const peakRms = Math.max(0, ...f.slices.map((s) => s.rms));
  const meanRms = f.slices.length ? f.slices.reduce((a, s) => a + s.rms, 0) / f.slices.length : 0;
  const activeTracks = [0, 1, 2, 3].filter((t) => f.slices.some((s) => s.tracks[t].rms > 0.001)).map((t) => t + 1);
  return {
    peak_rms: Number(peakRms.toFixed(5)),
    mean_rms: Number(meanRms.toFixed(5)),
    peak_dbfs: peakRms > 1e-6 ? Number((20 * Math.log10(peakRms)).toFixed(2)) : -120,
    active_tracks: activeTracks,
    audible: peakRms > 0.002,
  };
}

/** the cover for measured features: an SVG string (size px square) */
export function coverSvg(f, { size = 512, title = "" } = {}) {
  const C = size / 2, U = size / 512;
  const { sl, level, bright, H0, trackHue, SAT, LIFT, energy, lo, hi } = look(f);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${title ? title.replace(/"/g, "") + ": " : ""}cover drawn from its music">`);
  out.push(`<defs><radialGradient id="bg" cx="50%" cy="50%" r="70%"><stop offset="0%" stop-color="${hsl(H0, 50, 9 + energy * 7 + LIFT / 2)}"/><stop offset="100%" stop-color="${hsl(H0 + 15, 45, 3)}"/></radialGradient>`
    + `<radialGradient id="core" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="${hsl(H0, 95, 75, 0.95)}"/><stop offset="100%" stop-color="${hsl(H0, 95, 55, 0)}"/></radialGradient>`
    + `<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${3 * U}"/></filter></defs>`);
  out.push(`<rect width="${size}" height="${size}" fill="url(#bg)"/>`);
  // the beat ring: one dot a beat of what was heard
  const beats = clamp(Math.round(f.bpm * f.seconds / 60), 8, 160), rB = 244 * U;
  for (let b = 0; b < beats; b++) {
    const a = -Math.PI / 2 + 2 * Math.PI * b / beats;
    out.push(`<circle cx="${(C + rB * Math.cos(a)).toFixed(1)}" cy="${(C + rB * Math.sin(a)).toFixed(1)}" r="${((b % 4 ? 1.1 : 2) * U).toFixed(2)}" fill="${hsl(H0, 30, b % 4 ? 45 : 70, b % 4 ? 0.45 : 0.8)}"/>`);
  }
  // the mosaic: track rings of diamond tiles
  const r0 = 84 * U, band = 37 * U;
  for (let t = 0; t < NTRK; t++) {
    const rT = r0 + t * band + band / 2;
    const glowTiles = [];
    for (let k = 0; k < SLICES; k++) {
      const tr = sl[k].tracks[t], v = level(tr);
      if (v < 0.04) continue;
      const a = -Math.PI / 2 + 2 * Math.PI * (k + 0.5) / SLICES;
      const cx = C + rT * Math.cos(a), cy = C + rT * Math.sin(a);
      const half = (4 + v * v * (Math.min(band, 2 * Math.PI * rT / SLICES) * 0.78 - 4)) / 2;
      const hue = tr.note !== null ? trackHue[t] + ((tr.note - lo) / Math.max(1, hi - lo) - 0.5) * 50 : trackHue[t];
      const sat = f.drum[t] ? 15 + v * 25 : SAT, lum = (f.drum[t] ? 40 : 30) + v * 38 + LIFT;
      const rot = (a * 180 / Math.PI + 45).toFixed(1);
      const tile = `<rect x="${(cx - half).toFixed(1)}" y="${(cy - half).toFixed(1)}" width="${(2 * half).toFixed(1)}" height="${(2 * half).toFixed(1)}" rx="${(half * 0.22).toFixed(1)}" transform="rotate(${rot} ${cx.toFixed(1)} ${cy.toFixed(1)})"`;
      out.push(`${tile} fill="${hsl(hue, sat, lum, 0.35 + v * 0.6)}"${tr.onsets ? ` stroke="${hsl(hue, 90, 85, clamp(0.25 + tr.onsets * 0.18, 0, 0.9))}" stroke-width="${(0.8 * U).toFixed(2)}"` : ""}/>`);
      if (v > 0.72) glowTiles.push(`${tile} fill="${hsl(hue, 95, 70, 0.55)}"/>`);
    }
    if (glowTiles.length) out.push(`<g filter="url(#glow)">${glowTiles.join("")}</g>`);
  }
  // the melody: the highest pitched track's notes as a contour round the centre
  const raw = sl.map((s) => { const ns = s.tracks.map((t) => t.note).filter((n) => n !== null); return ns.length ? Math.max(...ns) : null; });
  const melo = raw.map((n, k) => {                                   // (median of 3: one-slice detection slips go)
    const w = [raw[(k + SLICES - 1) % SLICES], n, raw[(k + 1) % SLICES]].filter((v) => v !== null).sort((a, b) => a - b);
    return n === null || w.length < 2 ? null : w[w.length >> 1];
  });
  const pitched = melo.filter((n) => n !== null).length / SLICES;
  const pts = [];
  melo.forEach((n, k) => {
    if (n === null) return;
    const a = -Math.PI / 2 + 2 * Math.PI * (k + 0.5) / SLICES, r = (36 + ((n - lo) / Math.max(1, hi - lo)) * 36) * U;
    pts.push(`${(C + r * Math.cos(a)).toFixed(1)},${(C + r * Math.sin(a)).toFixed(1)}`);
  });
  if (pitched >= 0.4 && pts.length > 2) out.push(`<polygon points="${pts.join(" ")}" fill="${hsl(H0 + 170, 70, 60, 0.10)}" stroke="${hsl(H0 + 170, 85, 78, 0.85)}" stroke-width="${(1.4 * U).toFixed(2)}" stroke-linejoin="round"/>`);
  // the core: one tile, as large as the tune is loud
  const cr = (14 + energy * 22) * U;
  out.push(`<circle cx="${C}" cy="${C}" r="${(cr * 2.2).toFixed(1)}" fill="url(#core)" opacity="${(0.35 + energy * 0.4).toFixed(2)}"/>`);
  out.push(`<rect x="${(C - cr / 2).toFixed(1)}" y="${(C - cr / 2).toFixed(1)}" width="${cr.toFixed(1)}" height="${cr.toFixed(1)}" rx="${(cr * 0.2).toFixed(1)}" transform="rotate(45 ${C} ${C})" fill="${hsl(H0, 90, 78)}" stroke="#fff" stroke-width="${(1.2 * U).toFixed(2)}"/>`);
  out.push(`</svg>`);
  return out.join("\n");
}

/** the wide banner for the same features: time left to right, one row of tiles a track (T1 top), the melody as a line
 *  across, the beats along the bottom. Drawn for showing faded behind a title (the showcase cards), w x h px */
export function bannerSvg(f, { w = 720, h = 224, title = "" } = {}) {
  const { sl, level, H0, trackHue, SAT, LIFT, energy, lo, hi } = look(f);
  const U = h / 224, padX = 14 * U, top = 16 * U, rowH = (h - top - 28 * U) / NTRK, colW = (w - 2 * padX) / SLICES;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${title ? title.replace(/"/g, "") + ": " : ""}banner drawn from its music">`);
  out.push(`<defs><linearGradient id="bgw" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${hsl(H0 + 15, 45, 4)}"/><stop offset="100%" stop-color="${hsl(H0, 50, 9 + energy * 7 + LIFT / 2)}"/></linearGradient></defs>`);
  out.push(`<rect width="${w}" height="${h}" fill="url(#bgw)"/>`);
  for (let t = 0; t < NTRK; t++) {
    const cy = top + (t + 0.5) * rowH;
    for (let k = 0; k < SLICES; k++) {
      const tr = sl[k].tracks[t], v = level(tr);
      if (v < 0.04) continue;
      const cx = padX + (k + 0.5) * colW;
      const half = (3 * U + v * v * (Math.min(rowH, colW) * 0.92 - 3 * U)) / 2;
      const hue = tr.note !== null ? trackHue[t] + ((tr.note - lo) / Math.max(1, hi - lo) - 0.5) * 50 : trackHue[t];
      const sat = f.drum[t] ? 15 + v * 25 : SAT, lum = (f.drum[t] ? 40 : 30) + v * 38 + LIFT;
      out.push(`<rect x="${(cx - half).toFixed(1)}" y="${(cy - half).toFixed(1)}" width="${(2 * half).toFixed(1)}" height="${(2 * half).toFixed(1)}" rx="${(half * 0.22).toFixed(1)}" transform="rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${hsl(hue, sat, lum, 0.3 + v * 0.6)}"${tr.onsets ? ` stroke="${hsl(hue, 90, 85, clamp(0.25 + tr.onsets * 0.18, 0, 0.9))}" stroke-width="${(0.8 * U).toFixed(2)}"` : ""}/>`);
    }
  }
  // the melody: a line across, high notes high
  const raw = sl.map((s) => { const ns = s.tracks.map((t) => t.note).filter((n) => n !== null); return ns.length ? Math.max(...ns) : null; });
  const melo = raw.map((n, k) => { const wv = [raw[k - 1], n, raw[k + 1]].filter((v) => v != null).sort((a, b) => a - b); return n === null || wv.length < 2 ? null : wv[wv.length >> 1]; });
  if (melo.filter((n) => n !== null).length / SLICES >= 0.4) {
    const segs = []; let cur = [];
    melo.forEach((n, k) => {
      if (n === null) { if (cur.length > 1) segs.push(cur); cur = []; return; }
      cur.push(`${(padX + (k + 0.5) * colW).toFixed(1)},${(top + (1 - (n - lo) / Math.max(1, hi - lo)) * (NTRK * rowH)).toFixed(1)}`);
    });
    if (cur.length > 1) segs.push(cur);
    for (const sg of segs) out.push(`<polyline points="${sg.join(" ")}" fill="none" stroke="${hsl(H0 + 170, 85, 78, 0.75)}" stroke-width="${(1.6 * U).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round"/>`);
  }
  // the beats along the bottom
  const beats = clamp(Math.round(f.bpm * f.seconds / 60), 8, 160), by = h - 12 * U;
  for (let b = 0; b < beats; b++) {
    const x = padX + (b + 0.5) * (w - 2 * padX) / beats;
    out.push(`<circle cx="${x.toFixed(1)}" cy="${by.toFixed(1)}" r="${((b % 4 ? 1 : 1.8) * U).toFixed(2)}" fill="${hsl(H0, 30, b % 4 ? 45 : 70, b % 4 ? 0.45 : 0.8)}"/>`);
  }
  out.push(`</svg>`);
  return out.join("\n");
}

// ------------------------------------------------------------------------------------------------- CLI
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const wasmBytes = fs.readFileSync(path.join(ROOT, "engine/melodee.wasm"));
  if (args.includes("--catalog")) {
    const cat = JSON.parse(fs.readFileSync(path.join(ROOT, "tunes/tunes.json"), "utf8"));
    const dir = path.join(ROOT, "tunes/thumbs");
    fs.mkdirSync(dir, { recursive: true });
    for (const t of cat.tunes) {
      const f = await analyzeTsp(fs.readFileSync(path.join(ROOT, "tunes", t.file)), { wasmBytes });
      const svg = coverSvg(f, { title: t.name });
      fs.writeFileSync(path.join(dir, `${t.id}.svg`), svg);
      fs.writeFileSync(path.join(dir, `${t.id}-wide.svg`), bannerSvg(f, { title: t.name }));
      console.log(`${t.id.padEnd(18)} ${f.seconds.toFixed(1).padStart(5)} s  ${(svg.length / 1024).toFixed(1)} KB`);
    }
  } else if (args[0]) {
    const f = await analyzeTsp(fs.readFileSync(args[0]), { wasmBytes });
    const i = args.indexOf("--out");
    const svg = coverSvg(f, { title: path.basename(args[0], ".tsp").toUpperCase() });
    if (i >= 0) fs.writeFileSync(args[i + 1], svg); else process.stdout.write(svg);
  } else {
    console.error("usage: tessella_thumbnail.mjs <song.tsp> [--out cover.svg] | --catalog");
    process.exit(2);
  }
}
