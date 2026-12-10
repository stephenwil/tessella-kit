#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// Build a song from a song file (a module whose default export is a SONG SPEC, lib/tessella_compose.mjs) on the
// real engine, then save it, render it and print its share link:
//   node bin/compose_song.mjs songs/iron_comet.mjs [--tsp out.tsp] [--wav out.wav] [--link [studio_url]]
//                                                          [--seconds N]  (default: the whole SONG, up to 300 s)
//   node bin/compose_song.mjs --describe song.tsp [--json] [--out song.mjs] [--all]
//   node bin/compose_song.mjs --sounds             every ENGINE/PRESET a track can load
//   node bin/compose_song.mjs --params [TEXT]      the parameters (by name, range, value names), optionally only those named TEXT
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { Composer, describeTsp, formatSongModule } from "../lib/tessella_compose.mjs";
import { songLink } from "../lib/share.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true; };
const lookup = args[0] === "--sounds" || args[0] === "--params";
const descPath = args[0] === "--describe" ? opt("--describe") : undefined;
if (args[0] === "--describe" && (typeof descPath !== "string" || !descPath)) {
  console.error("usage: compose_song.mjs --describe <song.tsp> [--json] [--out song.mjs] [--all]");
  process.exit(2);
}
if (!lookup && !descPath && (!args[0] || args[0].startsWith("--"))) {
  console.error("usage: compose_song.mjs <song.mjs> [--tsp F] [--wav F] [--link [url]] [--seconds N]\n       compose_song.mjs --describe <song.tsp> [--json] [--out F] [--all]\n       compose_song.mjs --sounds | --params [TEXT]");
  process.exit(2);
}

const wasm = fs.readFileSync(path.join(ROOT, "engine/melodee.wasm"));

if (descPath) {
  const tsp = fs.readFileSync(path.resolve(descPath));
  const spec = await describeTsp(wasm, tsp, { includeDefaults: !!opt("--all") });
  const text = opt("--json") ? `${JSON.stringify(spec, null, 2)}\n` : formatSongModule(spec);
  if (typeof opt("--out") === "string") {
    fs.writeFileSync(path.resolve(opt("--out")), text);
    console.log(`described ${descPath} -> ${opt("--out")} (${spec.tracks.length} tracks, ${(spec.song || []).length} SONG rows, ${spec.tempo} BPM)`);
  } else {
    process.stdout.write(text);
  }
  process.exit(0);
}

const { instance } = await WebAssembly.instantiate(wasm, {});
const x = instance.exports;
x._initialize(); x.web_nor_erase(); x.web_boot();
if (!x.web_song_new) { console.error("this melodee.wasm has no compose exports: rebuild it from engine/tessella-engine-source.zip"); process.exit(1); }
x.web_stems_enable(1);

if (lookup) {
  const c = new Composer(x);
  if (args[0] === "--sounds") {
    for (const s of c.sounds()) console.log(`${s.engine}\n${s.presets.map((p) => `  ${s.engine}/${p}`).join("\n")}`);
  } else {
    for (const p of c.findParams(args[1] || "")) {
      const range = p.values ? p.values.filter(Boolean).join(" | ") : `${p.min}..${p.max}`;
      console.log(`${p.name.padEnd(22)} ${p.track ? "track " : "global"}  default ${String(p.values ? p.values[p.def - p.min] : p.def).padEnd(8)} ${range}`);
    }
  }
  process.exit(0);
}

const spec = (await import(pathToFileURL(path.resolve(args[0])).href)).default;
const c = new Composer(x);
const report = c.compose(spec);
for (const t of report.tracks) {
  const gen = t.generator ? `[${t.generator}] ` : "";
  console.log(`${t.track}  ${(t.sound || "").padEnd(18)} ${gen}${Object.entries(t.patterns).map(([k, n]) => `${k}:${n}`).join(" ")}`);
}
console.log(`SONG ${report.song_rows} rows, ${report.tempo} BPM, "${report.name}"`);
for (const w of report.warnings || []) console.warn(`warning: ${w}`);

// the record as a share link / .tsp keeps it: capture now (before playing moves the banks)
const n = x.web_song_get();
const tsp = new Uint8Array(x.memory.buffer, x.web_slot_buf(), n).slice();
if (opt("--tsp")) { fs.writeFileSync(opt("--tsp"), tsp); console.log(`tsp  ${opt("--tsp")} (${tsp.length} B)`); }
if (opt("--link")) {
  const url = await songLink(tsp, typeof opt("--link") === "string" ? opt("--link") : "https://stephenwil.github.io/tessella-showcase/sim/");
  console.log(`link ${url.length} chars\n${url}`);
}

// render: the whole SONG (it stops at its end) or --seconds
const maxSec = Number(opt("--seconds")) || 300, SR = 44100, B = 128;
c.play();
const L = [], R = [], stems = [[], [], [], []];
let frames = 0, tail = 0;
while (frames < maxSec * SR) {
  x.web_render(B);
  L.push(new Float32Array(x.memory.buffer, x.web_out_l(), B).slice());
  R.push(new Float32Array(x.memory.buffer, x.web_out_r(), B).slice());
  for (let t = 0; t < 4; t++) stems[t].push(new Float32Array(x.memory.buffer, x.web_out_stem(t), B).slice());
  frames += B;
  if (!x.web_playing() && !opt("--seconds") && (tail += B) > 1.5 * SR) break;   // (the ending's release)
}
const flat = (parts) => { const a = new Float32Array(parts.length * B); parts.forEach((p, i) => a.set(p, i * B)); return a; };
const l = flat(L), r = flat(R);
const db = (v) => (v > 0 ? 20 * Math.log10(v) : -120).toFixed(1);
const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
console.log(`render ${(frames / SR).toFixed(1)} s  peak ${db(Math.max(peak(l), peak(r)))} dBFS  rms ${db((rms(l) + rms(r)) / 2)} dBFS`);
stems.forEach((s, t) => { const a = flat(s); console.log(`  T${t + 1} peak ${db(peak(a))}  rms ${db(rms(a))}`); });
if (opt("--wav")) {
  const pcm = Buffer.alloc(l.length * 4);
  for (let i = 0; i < l.length; i++) {
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l[i])) * 32767), i * 4);
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r[i])) * 32767), i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(opt("--wav"), Buffer.concat([h, pcm]));
  console.log(`wav  ${opt("--wav")}`);
}
