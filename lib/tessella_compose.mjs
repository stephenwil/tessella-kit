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
//     tracks: [                                    // up to 4, T1..T4
//       { sound: "DRUM/909 KIT",                   // ENGINE/PRESET (list_sounds); default: keep the track's sound
//         params: { "LEVEL": 110, "FX SEND": 30 }, // central parameters by name (find_params), values or value names
//         patterns: {                              // banks A..H
//           A: "K+CH . CH . S+CH . CH CH",        // one token per step (STEP NOTATION), up to 64
//           B: { steps: "K . . K S . . .", div: "1/16" } } },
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
const LANES = { K: 0, BD: 0, KICK: 0, S: 1, SD: 1, SNARE: 1, CP: 2, CLAP: 2, CH: 3, HH: 3, OH: 4, T: 5, TOM: 5,
                RIM: 6, RS: 6, BELL: 7, CB: 7 };
const ST_NOTE = 0, ST_TIE = 1, ST_REST = 2, SF_ACCENT = 1, SF_SLIDE = 2;
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NSTEP = 64, NTRK = 4, ENGI_DRUM = 10;
const PID_GEN_MODE = 0x200, PID_TEMPO = 0x100;

/** "C4" / "Eb3" / "F#5" / "60" -> MIDI note number, or null */
export function noteNumber(tok) {
  if (/^\d+$/.test(tok)) { const n = +tok; return n >= 0 && n <= 127 ? n : null; }
  const m = /^([A-Ga-g])(#|b|s)?(-?\d)$/.exec(tok);
  if (!m) return null;
  const n = 12 * (+m[3] + 1) + PC[m[1].toUpperCase()] + (m[2] === "#" || m[2] === "s" ? 1 : m[2] === "b" ? -1 : 0);
  return n >= 0 && n <= 127 ? n : null;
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

export function tokens(text) {
  return String(text).replace(/\|/g, " ").trim().split(/\s+/).filter(Boolean);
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
  /** set by name or id; value: a number or one of the parameter's value names. Returns the value it took */
  set(nameOrId, track, value) {
    const p = this.param(nameOrId);
    let v = value;
    if (typeof v === "string" && !/^-?\d+$/.test(v.trim())) {
      const i = (p.values || []).findIndex((n) => n.toUpperCase() === v.toUpperCase().trim());
      if (i < 0) throw new Error(`${p.name}: no value "${value}"${p.values ? ` (one of ${p.values.filter(Boolean).join(", ")})` : ""}`);
      v = p.min + i;
    }
    const got = this.ex.web_pid_set(p.id, p.track ? track : 0, Number(v) | 0);
    if (got === 0x7FFFFFFF) throw new Error(`${p.name}: not settable here`);
    return got;
  }
  get(nameOrId, track = 0) {
    const p = this.param(nameOrId);
    const v = this.ex.web_pid_get(p.id, p.track ? track : 0);
    return p.values ? { value: v, name: p.values[v - p.min] } : { value: v };
  }

  isDrum(track) { return this.ex.web_track_engine(track) === ENGI_DRUM; }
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
    for (const t of spec.tracks || []) if (t.sound) this.findSound(t.sound);   // (a bad name fails before the song is wiped)
    for (const row of spec.song || []) if (!/^\s*[A-H]{1,4}\s*(?:[x*]\s*\d+)?\s*$/i.test(String(row))) throw new Error(`SONG row "${row}": a bank letter A..H per track, then e.g. "x2"`);
    if (x.web_playing()) { x.web_demo(); for (let i = 0; i < 8 && x.web_playing(); i++) x.web_render(128); }
    if (x.web_song_new()) throw new Error("could not start a new song (still playing)");
    if (spec.name) x.web_song_set_name(this.putTxt(spec.name));
    if (spec.tempo) report.tempo = this.set(PID_TEMPO, 0, spec.tempo);
    for (const [name, v] of Object.entries(spec.globals || {})) this.set(name, 0, v);
    (spec.tracks || []).slice(0, NTRK).forEach((t, i) => {
      const tr = { track: `T${i + 1}` };
      if (t.sound) tr.sound = this.setSound(i, t.sound);
      this.set(PID_GEN_MODE, i, t.generator || "STEP");
      this.set("QUANTIZE", i, t.quantize || "OFF");
      for (const [name, v] of Object.entries(t.params || {})) this.set(name, i, v);
      tr.patterns = {};
      for (const [letter, pat] of Object.entries(t.patterns || {})) {
        const bank = "ABCDEFGH".indexOf(letter.toUpperCase());
        if (bank < 0) throw new Error(`T${i + 1}: pattern banks are A..H, not "${letter}"`);
        const p = typeof pat === "string" ? { steps: pat } : pat;
        tr.patterns[letter.toUpperCase()] = this.writePattern(i, bank, p.steps, p.div ?? t.div ?? "1/16");
      }
      x.web_pattern_select(i, 0);
      report.tracks.push(tr);
    });
    report.song_rows = spec.song ? this.setSong(spec.song) : 0;
    report.name = spec.name || "";
    return report;
  }

  /** start: the SONG from its first row if it has one, else the patterns (nothing is loaded) */
  play() {
    if (!this.ex.web_playing() && this.ex.web_play()) throw new Error("could not start playback");
  }
}
