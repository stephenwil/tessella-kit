// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// Tessella compose: build a song on the real engine (melodee.wasm) from a plain description, so an agent (or a
// script) can write music instead of turning it in on the panel. Used by mcp/tessella_mcp_server.mjs
// (compose_song, list_sounds, find_params, set_params) and usable on its own:
//
//   import { Composer } from "./tessella_compose.mjs";
//   const c = new Composer(wasmExports);           // a booted engine (web_boot done)
//   c.compose(spec);                               // see SONG SPEC below; then save / render / share as usual
//
// SONG SPEC
//   { name: "STARFALL", tempo: 148,
//     globals: { "SEND FX 2 TYPE": "REVERB", "FX RETURN": 90 },
//     tracks: [                                    // up to 4, T1..T4
//       { sound: "DRUM/909 KIT",                   // ENGINE/PRESET (list_sounds); default: keep the track's sound
//         root: "D", scale: "MIN", quantize: "SNAP", // optional key, scale and quantizer (root: 0..11 or C..B)
//         generator: "STEP",                       // "STEP" (default), another mode ("TURING"), or { mode: "TURING", length: 16, prob: 25 }
//         params: { "LEVEL": 110, "FX SEND": 30 }, // central parameters by name (find_params), values or value names
//         patterns: {                              // banks A..H
//           A: "K+CH . CH . S+CH . CH CH",        // one token per step (STEP NOTATION), up to 64
//           B: { steps: "K . . K S . . .", div: "1/8" } } },
//       ... ],
//     song: ["AAAA x2", "BBBB", "ABAB x4"] }       // SONG rows: a bank letter per track, then an optional repeat
//
// STEP NOTATION (one token per step, whitespace or "|" between them; "|" is only for reading)
//   .            rest                    -        tie: hold the note before
//   C4 Eb3 F#5   a note (C4 = MIDI 60)   C4+E4+G4 up to 4 notes at once
//   K S CP CH OH T RIM BELL               drum lanes (DRUM tracks): kick, snare, clap, closed / open hat, tom, rim,
//                                         bell; combine with + ("K+CH")
//   suffixes     !  accent   ~  slide into the next step   *2..*8  ratchet   ?50  chance %   @90  velocity

export const DIVS = ["1/4", "1/8", "1/16", "1/32", "8T", "16T", "1/2", "1/1", "2BAR", "4BAR"];
const DIV_16THS = [4, 2, 1, 0.5, 4 / 3, 2 / 3, 8, 16, 32, 64];   /* each DIVS step, in 16th notes */

/** SONG rows whose T1 bank is shorter than another track's: the sequencer ends a row when T1's bank ends
 * (song_chain.c chain_tick), so the longer banks are cut off. lens[track][BANK] = length in 16ths */
export function songRowWarnings(rows, lens) {
  const out = [];
  rows.forEach((row, r) => {
    const m = /^\s*([A-H]{1,4})/i.exec(String(row));
    if (!m) return;
    const banks = m[1].toUpperCase().padEnd(4, m[1].slice(-1).toUpperCase());
    const t1 = lens[0] && lens[0][banks[0]];
    if (!t1) return;
    for (let k = 1; k < 4; k++) {
      const len = lens[k] && lens[k][banks[k]];
      if (len && len > t1 + 1e-9) {
        const bars = (v) => { const b = +(v / 16).toFixed(2); return `${b} bar${b === 1 ? "" : "s"}`; };
        out.push(`SONG row ${r + 1} "${String(row).trim()}": T1's bank ${banks[0]} lasts ${bars(t1)} but `
          + `T${k + 1}'s bank ${banks[k]} lasts ${bars(len)}; a row ends when T1's bank ends, so T${k + 1}'s is cut short `
          + `(make T1's bank as long, e.g. rests)`);
      }
    }
  });
  return out;
}
/** the send effects' routing traps, from the values the engine holds:
 *  fx = { mode: "CHAIN"|"SPLIT", types: [3 names], mixes: [3], sends: [[FX SEND, 2, 3] per track] } */
export function fxWarnings(fx) {
  const out = [];
  if (fx.mode !== "CHAIN") return out;
  fx.sends.forEach((s, t) => [1, 2].forEach((k) => {
    if (s[k] > 0) out.push(`T${t + 1}'s FX SEND ${k + 1} does nothing in FX MODE CHAIN (one send runs through all three `
      + `effects in a row); set "FX MODE": "SPLIT" to give each effect its own send`);
  }));
  // CHAIN runs SEND FX 1 -> 2 -> 3: a later ECHO hears the reverb as one channel, and its return is all that comes out
  const live = (k) => fx.types[k] !== "OFF" && fx.mixes[k] > 0;
  const isVerb = (t) => t === "REVERB" || t === "ROOM" || t === "HALL" || t === "SHIMMER";
  for (let a = 0; a < 3; a++) for (let b = a + 1; b < 3; b++) {
    if (live(a) && live(b) && isVerb(fx.types[a]) && fx.types[b] === "ECHO")
      out.push(`FX MODE CHAIN runs SEND FX ${a + 1} (${fx.types[a]}) into SEND FX ${b + 1} (ECHO), which is mono: the `
        + `${fx.types[a]} comes out late, quiet and without stereo; put the ECHO first, use stereo DELAY, or set "FX MODE": "SPLIT"`);
  }
  return out;
}

export const ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const LANE_NAMES = ["K", "S", "CP", "CH", "OH", "T", "RIM", "BELL"];
const LANES = { K: 0, BD: 0, KICK: 0, S: 1, SD: 1, SNARE: 1, CP: 2, CLAP: 2, CH: 3, HH: 3, OH: 4, T: 5, TOM: 5,
                RIM: 6, RS: 6, BELL: 7, CB: 7 };
const ST_NOTE = 0, ST_TIE = 1, ST_REST = 2, SF_ACCENT = 1, SF_SLIDE = 2;
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NSTEP = 64, NTRK = 4, NPAT = 8, ENGI_DRUM = 10;
const PID_GEN_MODE = 0x200, PID_TEMPO = 0x100;
const TSP_TIMING = 4, TSP_SONG = 5, TSP_NAME = 10;

const GEN_PREFIX = {
  STEP: "STEP ",
  TURING: "TURING ",
  EUCLID: "EUCLID ",
  MARKOV: "MARKOV ",
  MORPH: "MORPH ",
  ATLAS: "ATLAS ",
  BOUNCE: "BOUNCE ",
  AWAKE: "AWAKE ",
  POLY: "POLY ",
  QUAD: "QUAD ",
  CONSTL: "CONSTELLATION ",
  SERIES: "SERIES ",
  CHORD: "CHORD ",
  ANSWER: "ANSWER ",
};
const GEN_EXCLUDE_FROM_HOIST = new Set(["CHORD VOICING"]);

/** "C4" / "Eb3" / "F#5" / "60" -> MIDI note number, or null */
export function noteNumber(tok) {
  if (/^\d+$/.test(tok)) { const n = +tok; return n >= 0 && n <= 127 ? n : null; }
  const m = /^([A-Ga-g])(#|b|s)?(-?\d)$/.exec(tok);
  if (!m) return null;
  const n = 12 * (+m[3] + 1) + PC[m[1].toUpperCase()] + (m[2] === "#" || m[2] === "s" ? 1 : m[2] === "b" ? -1 : 0);
  return n >= 0 && n <= 127 ? n : null;
}

/** MIDI note number 0..127 -> "C4", "Eb3", "F#5", ... */
export function noteName(n) {
  const k = Math.max(0, Math.min(127, Number(n) | 0));
  return `${ROOTS[k % 12]}${Math.floor(k / 12) - 1}`;
}

/** 0..11 or "C" / "D" / "Eb" / "F#" -> 0..11; throws on anything else */
export function rootNumber(val) {
  if (typeof val === "number" && Number.isInteger(val) && val >= 0 && val <= 11) return val;
  const s = String(val).trim();
  if (/^\d+$/.test(s)) {
    const n = +s;
    if (n >= 0 && n <= 11) return n;
  }
  const m = /^([A-Ga-g])(#|b|s)?$/.exec(s);
  if (m) {
    const pc = PC[m[1].toUpperCase()] + (m[2] === "#" || m[2] === "s" ? 1 : m[2] === "b" ? -1 : 0);
    return ((pc % 12) + 12) % 12;
  }
  throw new Error(`root "${val}": 0..11 or a note name (C, C#, D, Eb, E, F, F#, G, Ab, A, Bb, B)`);
}

/** one token -> step fields; throws with the token on anything it cannot read */
export function parseStep(tok, drum) {
  const s = { notes: [], hit: 0, acc: 0, time: ST_REST, flags: 0, vel: 100, prob: 0, ratch: 1 };
  if (tok === "." || tok === "_") return s;
  if (tok === "-") { s.time = ST_TIE; return s; }
  let body = tok, accent = false;
  const mods = /([!~]|\*\d|\?\d{1,3}|@\d{1,3})+$/.exec(body);
  if (mods) {
    body = body.slice(0, mods.index);
    for (const m of mods[0].match(/[!~]|\*\d|\?\d{1,3}|@\d{1,3}/g)) {
      if (m === "!") accent = true;
      else if (m === "~") s.flags |= SF_SLIDE;
      else if (m[0] === "*") s.ratch = Math.max(1, Math.min(8, +m.slice(1)));
      else if (m[0] === "?") { const p = Math.max(0, Math.min(100, +m.slice(1))); s.prob = p >= 100 ? 0 : p === 0 ? 101 : p; }
      else if (m[0] === "@") s.vel = Math.max(1, Math.min(127, +m.slice(1)));
    }
  }
  for (const part of body.split("+")) {
    const lane = LANES[part.toUpperCase()];
    if (drum && lane !== undefined) { s.hit |= 1 << lane; continue; }
    const n = noteNumber(part);
    if (n === null) throw new Error(`cannot read step "${tok}"${drum ? " (DRUM lanes: K S CP CH OH T RIM BELL)" : ""}`);
    if (s.notes.length >= 4) throw new Error(`step "${tok}": at most 4 notes`);
    s.notes.push(n);
  }
  s.time = ST_NOTE;
  if (accent) { if (s.hit) s.acc = s.hit; else s.flags |= SF_ACCENT; }
  if (accent && s.vel === 100) s.vel = 120;
  return s;
}

/** step fields -> one STEP NOTATION token (exact inverse of parseStep) */
export function formatStep(s, drum) {
  if (!s || s.time === ST_REST) return ".";
  if (s.time === ST_TIE) return "-";
  const parts = [];
  if (drum && s.hit) {
    for (let bit = 0; bit < LANE_NAMES.length; bit++) {
      if (s.hit & (1 << bit)) parts.push(LANE_NAMES[bit]);
    }
  }
  if (s.notes && s.notes.length) {
    for (const n of s.notes) parts.push(noteName(n));
  }
  if (!parts.length) return ".";
  let tok = parts.join("+");
  const accent = s.hit ? (s.acc & s.hit) !== 0 : !!(s.flags & SF_ACCENT);
  if (accent) tok += "!";
  if (s.flags & SF_SLIDE) tok += "~";
  if (s.ratch > 1) tok += `*${s.ratch}`;
  if (s.prob > 0) tok += `?${s.prob >= 101 ? 0 : s.prob}`;
  const defaultVel = accent ? 120 : 100;
  if (s.vel > 0 && s.vel !== defaultVel) tok += `@${s.vel}`;
  return tok;
}

/** array of step objects + length -> readable STEP NOTATION string (with "|" every 4 steps when len >= 8) */
export function formatPattern(steps, len, drum) {
  const n = Math.max(1, Math.min(NSTEP, len | 0));
  const toks = [];
  for (let i = 0; i < n; i++) toks.push(formatStep(steps[i], drum));
  if (n >= 8 && n % 4 === 0) {
    const groups = [];
    for (let i = 0; i < n; i += 4) groups.push(toks.slice(i, i + 4).join(" "));
    return groups.join(" | ");
  }
  return toks.join(" ");
}

export function tokens(text) {
  return String(text).replace(/\|/g, " ").trim().split(/\s+/).filter(Boolean);
}

/** Walk a TSP1 record's TLV parts into a Map(partId -> { ver, data: Uint8Array }), or null if not TSP1 */
export function parseTspParts(b) {
  if (!b || b.length < 16 || b[0] !== 0x54 || b[1] !== 0x53 || b[2] !== 0x50 || b[3] !== 0x31) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const parts = new Map();
  let at = 12;
  for (let k = v.getUint16(8, true); k > 0 && at + 4 <= b.length; k--) {
    const id = b[at], ver = b[at + 1], len = v.getUint16(at + 2, true);
    parts.set(id, { ver, data: b.subarray(at + 4, Math.min(b.length, at + 4 + len)) });
    at += 4 + len;
  }
  return parts;
}

function genOwnerOfParam(name) {
  if (GEN_EXCLUDE_FROM_HOIST.has(name)) return null;
  for (const [mode, prefix] of Object.entries(GEN_PREFIX)) {
    if (name.startsWith(prefix)) return mode;
  }
  return null;
}

function genShortKey(mode, paramName) {
  if (mode === "ANSWER" && paramName === "ANSWER MODE") return "answer_mode";
  const prefix = GEN_PREFIX[mode];
  const rest = paramName.startsWith(prefix) ? paramName.slice(prefix.length) : paramName;
  return rest.toLowerCase().replace(/\s+/g, "_");
}

function normalizeGenMode(raw) {
  const s = String(raw || "STEP").toUpperCase().trim();
  return s === "CONSTELLATION" ? "CONSTL" : s;
}

export class Composer {
  constructor(ex) {
    this.ex = ex;
    this._pids = null;
  }
  get mem() { return this.ex.memory.buffer; }
  txt(n) { return new TextDecoder().decode(new Uint8Array(this.mem, this.ex.web_txt_buf(), n)); }
  putTxt(s) {
    const b = new TextEncoder().encode(String(s).slice(0, 63));
    new Uint8Array(this.mem, this.ex.web_txt_buf(), 64).fill(0).set(b);
    return b.length;
  }

  /** every engine one can pick, with its presets */
  sounds() {
    const out = [];
    for (let e = 0; e < this.ex.web_engine_count(); e++) {
      if (!this.ex.web_engine_ok(e)) continue;
      const presets = [];
      for (let k = 0; k < this.ex.web_preset_count(e); k++) presets.push(this.txt(this.ex.web_preset_name(e, k)));
      out.push({ engine: this.txt(this.ex.web_engine_name(e)), index: e, presets });
    }
    return out;
  }
  /** "FM6/SAW BASS" (or "SAW BASS" when only one engine has it) -> { e, k, name } */
  findSound(spec) {
    const want = String(spec).toUpperCase().trim();
    const [en, pn] = want.includes("/") ? want.split("/").map((s) => s.trim()) : [null, want];
    const hits = [];
    for (const s of this.sounds()) {
      if (en && s.engine !== en) continue;
      s.presets.forEach((p, k) => { if (p === pn) hits.push({ e: s.index, k, name: `${s.engine}/${p}` }); });
    }
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new Error(`no sound "${spec}" (list_sounds shows them, as ENGINE/PRESET)`);
    throw new Error(`"${spec}" is in several engines: ${hits.map((h) => h.name).join(", ")}; say which`);
  }

  /** the central parameters: { id, name, track, min, max, def, values? } */
  params() {
    if (this._pids) return this._pids;
    const x = this.ex, out = [];
    for (let i = 0; i < x.web_pid_count(); i++) {
      const flags = x.web_pid_flags(i);
      if (flags & 2) continue;                                      // (actions: buttons, not values)
      const id = x.web_pid_id(i), name = this.txt(x.web_pid_name(i));
      const min = x.web_pid_range(id, 0, 0), max = x.web_pid_range(id, 0, 1), def = x.web_pid_range(id, 0, 2);
      if (min === 0x7FFFFFFF) continue;
      const p = { id, name, track: !!(flags & 1), device: !!(flags & 4), min, max, def };
      if (x.web_pid_range(id, 0, 4) === 1 && max - min < 128) {
        p.values = [];
        for (let v = min; v <= max; v++) p.values.push(this.txt(x.web_pid_value_name(id, 0, v)));
      }
      out.push(p);
    }
    return (this._pids = out);
  }
  findParams(query) {
    const q = String(query || "").toUpperCase();
    return this.params().filter((p) => p.name.includes(q));
  }
  param(nameOrId) {
    const p = typeof nameOrId === "number"
      ? this.params().find((q) => q.id === nameOrId)
      : this.params().find((q) => q.name === String(nameOrId).toUpperCase().trim());
    if (!p) throw new Error(`no parameter "${nameOrId}" (find_params lists them)`);
    return p;
  }
  _resolveValue(p, value) {
    if (p.name === "ROOT" && typeof value === "string" && !/^-?\d+$/.test(value.trim())) return rootNumber(value);
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (p.values) {
        const i = p.values.findIndex((n) => n.toUpperCase() === trimmed.toUpperCase());
        if (i >= 0) return p.min + i;
      }
      if (!/^-?\d+$/.test(trimmed)) {
        throw new Error(`${p.name}: no value "${value}"${p.values ? ` (one of ${p.values.filter(Boolean).join(", ")})` : ""}`);
      }
    }
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error(`${p.name}: invalid value "${value}"`);
    return n | 0;
  }
  /** set by name or id; value: a number or one of the parameter's value names. Returns the value it took */
  set(nameOrId, track, value) {
    const p = this.param(nameOrId);
    const v = this._resolveValue(p, value);
    const got = this.ex.web_pid_set(p.id, p.track ? track : 0, v);
    if (got === 0x7FFFFFFF) throw new Error(`${p.name}: not settable here`);
    return got;
  }
  get(nameOrId, track = 0) {
    const p = this.param(nameOrId);
    const v = this.ex.web_pid_get(p.id, p.track ? track : 0);
    return p.values ? { value: v, name: p.values[v - p.min] } : { value: v };
  }

  /** parse and validate track.generator (string or { mode, ...settings }) -> { mode, settings: [[paramName, val], ...] } */
  parseGenerator(gen) {
    const gmParam = this.param(PID_GEN_MODE);
    if (gen === undefined || gen === null) return { mode: "STEP", settings: [] };
    if (typeof gen === "string") {
      const mode = normalizeGenMode(gen);
      this._resolveValue(gmParam, mode);
      return { mode, settings: [] };
    }
    if (typeof gen !== "object" || Array.isArray(gen)) {
      throw new Error(`generator must be a mode name (e.g. "TURING") or an object { mode, ... }`);
    }
    const mode = normalizeGenMode(gen.mode || "STEP");
    this._resolveValue(gmParam, mode);
    const prefix = GEN_PREFIX[mode] || `${mode} `;
    const byName = new Map(this.params().map((p) => [p.name, p]));
    const settings = [];
    for (const [k, v] of Object.entries(gen)) {
      if (k === "mode") continue;
      const norm = String(k).toUpperCase().replace(/_/g, " ").trim();
      const cand = byName.get(`${prefix}${norm}`) || byName.get(norm);
      if (!cand || !cand.track) {
        const valid = this.params()
          .filter((p) => p.track && genOwnerOfParam(p.name) === mode)
          .map((p) => genShortKey(mode, p.name));
        throw new Error(`generator ${mode}: unknown setting "${k}"${valid.length ? ` (try ${valid.join(", ")})` : ""}`);
      }
      this._resolveValue(cand, v);
      settings.push([cand.name, v]);
    }
    return { mode, settings };
  }

  isDrum(track) { return this.ex.web_track_engine(track) === ENGI_DRUM; }
  trackSoundName(track) {
    const e = this.ex.web_track_engine(track), k = this.ex.web_track_preset(track);
    if (!this.ex.web_engine_ok(e)) return null;
    const en = this.txt(this.ex.web_engine_name(e));
    const pn = k < this.ex.web_preset_count(e) ? this.txt(this.ex.web_preset_name(e, k)) : "";
    return pn ? `${en}/${pn}` : en;
  }
  setSound(track, spec) {
    const s = this.findSound(spec);
    if (this.ex.web_track_sound(track, s.e, s.k)) throw new Error(`T${track + 1}: could not load ${s.name}`);
    return s.name;
  }

  /** write steps (STEP NOTATION text or an array of tokens) into bank 0..7 of a track */
  writePattern(track, bank, steps, div) {
    const toks = Array.isArray(steps) ? steps : tokens(steps);
    if (!toks.length || toks.length > NSTEP) throw new Error(`T${track + 1} ${"ABCDEFGH"[bank]}: 1..64 steps, got ${toks.length}`);
    const drum = this.isDrum(track);
    const size = this.ex.web_step_size();
    const buf = new Uint8Array(this.mem, this.ex.web_steps_buf(), size * NSTEP);
    buf.fill(0);
    for (let i = 0; i < NSTEP; i++) buf[i * size + 5] = ST_REST;
    toks.forEach((tok, i) => {
      let s;
      try { s = parseStep(tok, drum); } catch (err) { throw new Error(`T${track + 1} ${"ABCDEFGH"[bank]} step ${i + 1}: ${err.message}`); }
      const o = i * size;
      s.notes.forEach((n, k) => { buf[o + k] = n; });
      buf[o + 4] = s.notes.length;
      buf[o + 5] = s.time & 15;
      buf[o + 6] = s.flags;
      buf[o + 7] = s.time === ST_NOTE ? s.vel : 0;
      buf[o + 8] = s.hit;
      buf[o + 9] = s.acc;
      buf[o + 10] = s.prob;
      const r = s.ratch - 1;
      buf[o + 11] = (r & 3) | ((r & 4) << 4);
    });
    let d = -1;
    if (div !== undefined && div !== null) {
      d = DIVS.indexOf(String(div).toUpperCase());
      if (d < 0) throw new Error(`div "${div}": one of ${DIVS.join(" ")}`);
    }
    if (this.ex.web_pattern_put(track, bank, toks.length, d)) throw new Error(`T${track + 1}: could not write bank ${"ABCDEFGH"[bank]}`);
    return toks.length;
  }

  /** read all 64 steps of (track, bank) via web_pattern_get() into structured step objects */
  readPattern(track, bank) {
    if (this.ex.web_pattern_get(track, bank)) throw new Error(`T${track + 1}: could not read bank ${"ABCDEFGH"[bank]}`);
    const size = this.ex.web_step_size();
    const buf = new Uint8Array(this.mem, this.ex.web_steps_buf(), size * NSTEP);
    const out = [];
    for (let i = 0; i < NSTEP; i++) {
      const o = i * size;
      const n = Math.min(4, buf[o + 4]);
      const notes = [];
      for (let k = 0; k < n; k++) notes.push(buf[o + k]);
      const sub = buf[o + 11];
      out.push({
        notes,
        time: buf[o + 5] & 15,
        flags: buf[o + 6],
        vel: buf[o + 7],
        hit: buf[o + 8],
        acc: buf[o + 9],
        prob: buf[o + 10],
        ratch: ((sub & 3) | ((sub >> 4) & 4)) + 1,
      });
    }
    return out;
  }

  /** SONG rows: ["AAAA x2", "ABAB", ...] (a bank letter per track, optional repeat 1..16); [] clears */
  setSong(rows) {
    const per = 1 + NTRK;
    const buf = new Uint8Array(this.mem, this.ex.web_steps_buf(), per * 16).fill(0);
    if (rows.length > 16) throw new Error("a SONG has at most 16 rows");
    rows.forEach((row, r) => {
      const m = /^\s*([A-H]{1,4})\s*(?:[x*]\s*(\d+))?\s*$/i.exec(String(row));
      if (!m) throw new Error(`SONG row ${r + 1} "${row}": a bank letter A..H per track, then e.g. "x2"`);
      const banks = m[1].toUpperCase().padEnd(NTRK, m[1].slice(-1).toUpperCase());
      buf[r * per] = Math.max(1, Math.min(16, +(m[2] || 1)));
      for (let k = 0; k < NTRK; k++) buf[r * per + 1 + k] = banks.charCodeAt(k) - 65;
    });
    if (this.ex.web_song_put(rows.length)) throw new Error("could not set the SONG (stop first)");
    return rows.length;
  }

  /** build a whole song from a SONG SPEC (see the top of this file); the engine must be stopped */
  compose(spec) {
    const x = this.ex, report = { tracks: [] };
    // Validate everything before wiping the current song
    for (const [name, v] of Object.entries(spec.globals || {})) this._resolveValue(this.param(name), v);
    const parsedGens = [];
    for (const t of (spec.tracks || []).slice(0, NTRK)) {
      if (t.sound) this.findSound(t.sound);
      if (t.root !== undefined && t.root !== null) rootNumber(t.root);
      if (t.scale !== undefined && t.scale !== null) this._resolveValue(this.param("SCALE"), t.scale);
      if (t.quantize !== undefined && t.quantize !== null) this._resolveValue(this.param("QUANTIZE"), t.quantize);
      if (t.div !== undefined && t.div !== null && DIVS.indexOf(String(t.div).toUpperCase()) < 0) {
        throw new Error(`div "${t.div}": one of ${DIVS.join(" ")}`);
      }
      parsedGens.push(this.parseGenerator(t.generator));
      for (const [name, v] of Object.entries(t.params || {})) this._resolveValue(this.param(name), v);
    }
    for (const row of spec.song || []) if (!/^\s*[A-H]{1,4}\s*(?:[x*]\s*\d+)?\s*$/i.test(String(row))) throw new Error(`SONG row "${row}": a bank letter A..H per track, then e.g. "x2"`);

    if (x.web_playing()) { x.web_demo(); for (let i = 0; i < 8 && x.web_playing(); i++) x.web_render(128); }
    if (x.web_song_new()) throw new Error("could not start a new song (still playing)");
    if (spec.name) x.web_song_set_name(this.putTxt(spec.name));
    if (spec.tempo) report.tempo = this.set(PID_TEMPO, 0, spec.tempo);
    for (const [name, v] of Object.entries(spec.globals || {})) this.set(name, 0, v);
    const lens = [];
    (spec.tracks || []).slice(0, NTRK).forEach((t, i) => {
      const tr = { track: `T${i + 1}` };
      lens[i] = {};
      if (t.sound) tr.sound = this.setSound(i, t.sound);
      const gen = parsedGens[i];
      this.set(PID_GEN_MODE, i, gen.mode);
      if (gen.mode !== "STEP") tr.generator = gen.mode;
      this.set("QUANTIZE", i, t.quantize || "OFF");
      if (t.root !== undefined && t.root !== null) this.set("ROOT", i, rootNumber(t.root));
      if (t.scale !== undefined && t.scale !== null) this.set("SCALE", i, t.scale);
      const trackParams = Object.entries(t.params || {});
      for (const [name, v] of trackParams) if (name.toUpperCase().trim() === "EVOLVE ROLL") this.set(name, i, v);
      for (const [name, v] of gen.settings) this.set(name, i, v);
      const hasPatterns = t.patterns && Object.keys(t.patterns).length > 0;
      if (t.div !== undefined && t.div !== null && !hasPatterns) this.set("PATTERN DIVISION", i, String(t.div).toUpperCase());
      for (const [name, v] of trackParams) if (name.toUpperCase().trim() !== "EVOLVE ROLL") this.set(name, i, v);
      tr.patterns = {};
      for (const [letter, pat] of Object.entries(t.patterns || {})) {
        const bank = "ABCDEFGH".indexOf(letter.toUpperCase());
        if (bank < 0) throw new Error(`T${i + 1}: pattern banks are A..H, not "${letter}"`);
        const p = typeof pat === "string" ? { steps: pat } : pat;
        const div = p.div ?? t.div ?? "1/16";
        tr.patterns[letter.toUpperCase()] = this.writePattern(i, bank, p.steps, div);
        lens[i][letter.toUpperCase()] = tr.patterns[letter.toUpperCase()] * DIV_16THS[DIVS.indexOf(String(div).toUpperCase())];
      }
      x.web_pattern_select(i, 0);
      report.tracks.push(tr);
    });
    report.song_rows = spec.song ? this.setSong(spec.song) : 0;
    const name = (pn) => { const p = this.param(pn); return p.values[x.web_pid_get(p.id, 0) - p.min]; };
    const num = (pn, t = 0) => x.web_pid_get(this.param(pn).id, t);
    const warnings = songRowWarnings(spec.song || [], lens).concat(fxWarnings({
      mode: name("FX MODE"),
      types: [1, 2, 3].map((k) => name(`SEND FX ${k} TYPE`)),
      mixes: [1, 2, 3].map((k) => num(`SEND FX ${k} MIX`)),
      sends: [0, 1, 2, 3].map((t) => ["FX SEND", "FX SEND 2", "FX SEND 3"].map((pn) => num(pn, t))),
    }));
    if (warnings.length) report.warnings = warnings;
    report.name = spec.name || "";
    return report;
  }

  /**
   * Read the engine's current song back into an editable, round-trippable SONG SPEC.
   * Pass `baseline` (from `captureBaseline()`) for minimal sound-preset-aware param diffs;
   * `describeTsp(wasmBytes, tspBytes)` computes it automatically without touching any live engine.
   */
  describe({ baseline = null, includeDefaults = false } = {}) {
    const x = this.ex;
    const len = x.web_song_get() >>> 0;
    const tsp = len ? new Uint8Array(this.mem, x.web_slot_buf(), len).slice() : null;
    const parts = tsp ? parseTspParts(tsp) : null;

    // 1. Name (TSP_NAME) & Tempo
    let name = "";
    if (parts && parts.has(TSP_NAME)) {
      const raw = parts.get(TSP_NAME).data;
      const z = raw.indexOf(0);
      name = String.fromCharCode(...(z < 0 ? raw : raw.subarray(0, z))).trim();
    }
    const tempo = x.web_pid_get(PID_TEMPO, 0);

    // 2. SONG rows (TSP_SONG: 36-byte chain_config_t + 16x4 chain_patterns)
    const song = [];
    const referencedBanks = [new Set(), new Set(), new Set(), new Set()];
    if (parts && parts.has(TSP_SONG)) {
      const d = parts.get(TSP_SONG).data;
      if (d.length >= 36 + 16 * NTRK) {
        const count = Math.min(16, d[0]);
        for (let r = 0; r < count; r++) {
          const repeat = Math.max(1, Math.min(16, d[4 + r * 2 + 1] || 1));
          let letters = "";
          for (let tr = 0; tr < NTRK; tr++) {
            const b = Math.min(NPAT - 1, d[36 + r * NTRK + tr]);
            referencedBanks[tr].add(b);
            letters += "ABCDEFGH"[b];
          }
          song.push(repeat > 1 ? `${letters} x${repeat}` : letters);
        }
      }
    }

    // 3. Per-bank timing (TSP_TIMING: 4 tracks x 8 banks x 4 bytes [len, div, swing, gate])
    const timing = parts && parts.has(TSP_TIMING) ? parts.get(TSP_TIMING).data : null;
    const bankTiming = (tr, bank) => {
      if (timing && timing.length >= NTRK * NPAT * 4) {
        const o = (tr * NPAT + bank) * 4;
        return { len: Math.max(1, Math.min(NSTEP, timing[o] || 16)), div: timing[o + 1], swing: timing[o + 2], gate: timing[o + 3] };
      }
      return { len: x.web_pid_get(this.param("PATTERN LENGTH").id, tr) || 16, div: x.web_pid_get(this.param("PATTERN DIVISION").id, tr), swing: 0, gate: 64 };
    };

    const allParams = this.params();
    const fmtVal = (p, v) => (p.values && v >= p.min && v - p.min < p.values.length ? p.values[v - p.min] : v);

    // 4. Globals (excluding TEMPO and device-only settings)
    const globals = {};
    for (const p of allParams) {
      if (p.track || p.device || p.id === PID_TEMPO) continue;
      const v = x.web_pid_get(p.id, 0);
      const base = baseline ? baseline.globals.get(p.id) : p.def;
      if (includeDefaults || v !== base) globals[p.name] = fmtVal(p, v);
    }

    // 5. Tracks T1..T4
    const keyLinked = this.get("KEY LINK", 0).name === "LINKED";
    const tracks = [];
    for (let tr = 0; tr < NTRK; tr++) {
      const sound = this.trackSoundName(tr);
      const drum = this.isDrum(tr);
      const baseMap = baseline ? baseline.tracks[tr] : null;
      const baseOf = (p) => (baseMap ? baseMap.get(p.id) : x.web_pid_range(p.id, tr, 2));

      const genModeP = this.param(PID_GEN_MODE);
      const genMode = fmtVal(genModeP, x.web_pid_get(genModeP.id, tr));
      const rootP = this.param("ROOT");
      const rootVal = x.web_pid_get(rootP.id, tr);
      const scaleP = this.param("SCALE");
      const scaleVal = x.web_pid_get(scaleP.id, tr);
      const qntP = this.param("QUANTIZE");
      const qntVal = x.web_pid_get(qntP.id, tr);
      const patGenOn = this.get("PAT GEN", tr).name === "ON";

      // Patterns across banks A..H
      const rawBanks = [];
      for (let b = 0; b < NPAT; b++) {
        const steps = this.readPattern(tr, b);
        const tm = bankTiming(tr, b);
        let hasEvent = false;
        for (let s = 0; s < tm.len; s++) {
          if (steps[s].time !== ST_REST) { hasEvent = true; break; }
        }
        const refCustom = referencedBanks[tr].has(b) && (tm.len !== 16 || tm.div !== 2);
        if (hasEvent || refCustom) {
          rawBanks.push({
            letter: "ABCDEFGH"[b],
            steps: formatPattern(steps, tm.len, drum),
            div: DIVS[tm.div] || "1/16",
          });
        }
      }

      // Hoist common division if all emitted banks share a non-default div
      let trackDiv = null;
      const patterns = {};
      if (rawBanks.length) {
        const uniqueDivs = [...new Set(rawBanks.map((b) => b.div))];
        if (uniqueDivs.length === 1 && uniqueDivs[0] !== "1/16") trackDiv = uniqueDivs[0];
        const defaultBankDiv = trackDiv || "1/16";
        for (const b of rawBanks) {
          patterns[b.letter] = b.div === defaultBankDiv ? b.steps : { steps: b.steps, div: b.div };
        }
      } else {
        const divP = this.param("PATTERN DIVISION");
        const curDiv = fmtVal(divP, x.web_pid_get(divP.id, tr));
        const baseDiv = fmtVal(divP, baseOf(divP));
        if (includeDefaults || curDiv !== baseDiv) trackDiv = curDiv;
      }

      // Generator-specific non-default settings + remaining track params
      const genSettings = {};
      const params = {};
      for (const p of allParams) {
        if (!p.track || p.device) continue;
        if (p.id === PID_GEN_MODE || p.name === "ROOT" || p.name === "SCALE" || p.name === "QUANTIZE") continue;
        if (p.name === "PATTERN DIVISION") continue;
        if (p.name === "PATTERN LENGTH" && rawBanks.length) continue;
        const v = x.web_pid_get(p.id, tr);
        const base = baseOf(p);
        if (!baseline && p.name === "EVOLVE ROLL" && v === 0) continue;
        const owner = genOwnerOfParam(p.name);
        if (owner) {
          if (owner === genMode) {
            if (includeDefaults || v !== base) genSettings[genShortKey(genMode, p.name)] = fmtVal(p, v);
          } else if (includeDefaults || (patGenOn && v !== base)) {
            params[p.name] = fmtVal(p, v);
          }
          continue;
        }
        if (includeDefaults || v !== base) params[p.name] = fmtVal(p, v);
      }

      const entry = {};
      if (sound) entry.sound = sound;
      // Show root & scale whenever non-default, or on melodic generative tracks for clarity
      const showKey = !drum && genMode !== "STEP";
      if (includeDefaults || showKey || rootVal !== baseOf(rootP)) entry.root = ROOTS[rootVal % 12];
      if (includeDefaults || showKey || scaleVal !== baseOf(scaleP)) entry.scale = fmtVal(scaleP, scaleVal);
      if (includeDefaults || qntVal !== baseOf(qntP)) entry.quantize = fmtVal(qntP, qntVal);
      if (Object.keys(genSettings).length) {
        entry.generator = { mode: genMode, ...genSettings };
      } else if (includeDefaults || genMode !== "STEP") {
        entry.generator = genMode;
      }
      if (trackDiv) entry.div = trackDiv;
      if (Object.keys(params).length) entry.params = params;
      if (rawBanks.length) entry.patterns = patterns;

      const onlyInheritedKey = keyLinked && drum && genMode === "STEP" && !rawBanks.length && entry.quantize === undefined;
      const untouched = baseline && !includeDefaults && !rawBanks.length && genMode === "STEP"
        && sound === baseline.defaultSounds[tr]
        && (onlyInheritedKey || (entry.root === undefined && entry.scale === undefined))
        && entry.quantize === undefined
        && !entry.generator && !entry.div && !entry.params && !referencedBanks[tr].size;
      tracks.push({ entry, untouched });
    }

    // Trim trailing untouched default tracks so 1-3 track songs stay concise
    while (tracks.length > 1 && tracks[tracks.length - 1].untouched) tracks.pop();

    const spec = {};
    if (name) spec.name = name;
    spec.tempo = tempo;
    if (Object.keys(globals).length) spec.globals = globals;
    spec.tracks = tracks.map((t) => t.entry);
    if (song.length) spec.song = song;
    return spec;
  }

  /** start: the SONG from its first row if it has one, else the patterns (nothing is loaded) */
  play() {
    if (!this.ex.web_playing() && this.ex.web_play()) throw new Error("could not start playback");
  }
}

/**
 * Capture the exact post-`web_song_new()` + post-`web_track_sound()` parameter baseline on a scratch engine.
 * Warning: calls `web_song_new()` on `ex`, so pass a scratch instance, never a live playing engine.
 */
export function captureBaseline(ex, trackSounds) {
  if (ex.web_playing()) { ex.web_demo(); for (let i = 0; i < 8 && ex.web_playing(); i++) ex.web_render(128); }
  if (ex.web_song_new()) throw new Error("captureBaseline: engine must be stopped");
  const c = new Composer(ex);
  const defaultSounds = [0, 1, 2, 3].map((tr) => c.trackSoundName(tr));
  const globals = new Map();
  for (const p of c.params()) {
    if (!p.track && !p.device) globals.set(p.id, ex.web_pid_get(p.id, 0));
  }
  const tracks = [];
  for (let tr = 0; tr < NTRK; tr++) {
    const s = trackSounds && trackSounds[tr];
    if (s && s.e !== undefined && s.k !== undefined && ex.web_engine_ok(s.e) && s.k < ex.web_preset_count(s.e)) {
      ex.web_track_sound(tr, s.e, s.k);
    }
    const m = new Map();
    for (const p of c.params()) {
      if (p.track && !p.device) m.set(p.id, ex.web_pid_get(p.id, tr));
    }
    tracks.push(m);
  }
  return { globals, tracks, defaultSounds };
}

/**
 * Reverse-engineer any `.tsp` buffer into an editable SONG SPEC on a fresh scratch WASM instance
 * (never touches a live engine or its slots).
 */
export async function describeTsp(wasmBytes, tspBytes, opts = {}) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const x = instance.exports;
  x._initialize();
  x.web_nor_erase();
  x.web_boot();
  const raw = tspBytes instanceof Uint8Array ? tspBytes : new Uint8Array(tspBytes);
  const maxLen = x.web_slot_buf_size() >>> 0;
  if (raw.length < 16 || raw.length > maxLen) throw new Error(`invalid .tsp size (${raw.length} B)`);
  new Uint8Array(x.memory.buffer, x.web_slot_buf(), raw.length).set(raw);
  if (x.web_slot_put(0, raw.length)) throw new Error("invalid or unsupported .tsp record");
  x.web_demo();
  x.web_render(128);
  if (x.web_playing()) { x.web_demo(); for (let i = 0; i < 8 && x.web_playing(); i++) x.web_render(128); }
  const trackSounds = [0, 1, 2, 3].map((tr) => ({ e: x.web_track_engine(tr), k: x.web_track_preset(tr) }));
  // Capture live state on a second scratch? No: read TSP first? Even simpler:
  // Snapshot baseline on a second tiny instance OR read everything first via a tiny 2-step helper.
  const { instance: baseInst } = await WebAssembly.instantiate(wasmBytes, {});
  const bx = baseInst.exports;
  bx._initialize();
  bx.web_nor_erase();
  bx.web_boot();
  const baseline = captureBaseline(bx, trackSounds);
  return new Composer(x).describe({ ...opts, baseline });
}

/** Format a SONG SPEC object as a clean, editable ES module (`export default { ... };`) */
export function formatSongModule(spec) {
  return `// Tessella SONG SPEC (generated by describe_song)\nexport default ${JSON.stringify(spec, null, 2)};\n`;
}

