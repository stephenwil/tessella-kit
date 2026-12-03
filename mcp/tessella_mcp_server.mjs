#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
/**
 * Tessella MCP Server (tessella_mcp_server.mjs)
 *
 * Production-grade Model Context Protocol (MCP 2024-11-05) JSON-RPC 2.0 stdio server
 * backed directly by Tessella Studio's compiled WebAssembly DSP engine (melodee.wasm).
 *
 * Capabilities:
 *  - Browse, load, inspect, and save .tsp generative tune carts (Slots A-D)
 *  - Drive transport, virtual panel buttons/encoders/keys, and MIDI IN/OUT
 *  - Offline-render lossless 16-bit/44.1kHz Stereo WAV with perceptual audio analysis
 *  - Offline-render 4-Track Isolated Stems + Master Stereo Mix into a CRC-32 .zip archive
 *  - Render deterministic SVG covers/banners from the music and bundle showcase submissions
 *  - Expose live MCP Resources (tessella://tunes, tessella://state)
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { songLink, songParam, decodeSong, tspName } from "../lib/share.js";
import { Composer, describeTsp } from "../lib/tessella_compose.mjs";
import { analyzeTsp, coverSvg, bannerSvg, accentColor, audioStats } from "../lib/tessella_thumbnail.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WASM_PATH = path.join(REPO_ROOT, "engine/melodee.wasm");
const DEMOS_DIR = path.join(REPO_ROOT, "tunes");
const TUNES_JSON_PATH = path.join(REPO_ROOT, "tunes/tunes.json");

const SERVER_INFO = { name: "tessella-studio-mcp", version: "1.0.0" };
const PROTOCOL_VERSION = "2024-11-05";
const SAMPLE_RATE = 44100;

const GEN_MODES = [
  "STEP", "TURING", "EUCLID", "MARKOV", "MORPH", "ATLAS",
  "BOUNCE", "AWAKE", "POLY", "QUAD", "CONSTL", "SERIES",
  "CHORD", "ANSWER",
];

const BUTTON_MAP = {
  FX: 0, SCL: 1, ENV: 2, LFO: 3, EDIT: 4, GLO: 5,
  HOME: 6, SAVE: 7, ARP: 8, SEQ: 9, PLAY: 10, REC: 11,
  "OCT-": 12, OCTDN: 12, "OCT+": 13, OCTUP: 13,
};

const ENCODER_MAP = {
  SELECT: 0, ALGO: 1, ALGORITHM: 1, PRESETS: 2, PRESET: 2,
  K1: 3, KNOB1: 3, K2: 4, KNOB2: 4, K3: 5, KNOB3: 5, K4: 6, KNOB4: 6,
};

const MIDI_OUT_MODES = { KEYS: 0, ALL: 1, OFF: 2 };
const MIDI_OUT_NAMES = ["KEYS", "ALL", "OFF"];

// ------------------------------------------------------------------ WAV & CRC-32 ZIP Encoders

function floatToInt16(v) {
  const s = Math.max(-1, Math.min(1, v));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF);
}

function encodeStereoWav(left, right, sampleRate = SAMPLE_RATE) {
  const frames = Math.min(left.length, right.length);
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(floatToInt16(left[i]), off);
    buf.writeInt16LE(floatToInt16(right[i]), off + 2);
    off += 4;
  }
  return buf;
}

function encodeMonoWav(mono, sampleRate = SAMPLE_RATE) {
  const frames = mono.length;
  const dataBytes = frames * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(floatToInt16(mono[i]), off);
    off += 2;
  }
  return buf;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function encodeZip(entries) {
  const now = new Date();
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const dataBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const crc = crc32(dataBuf);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034B50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014B50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(lh, dataBuf);
    centralParts.push(cd);
    offset += lh.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function analyzeAudio(left, right, sampleRate = SAMPLE_RATE) {
  const n = Math.min(left.length, right.length);
  let peak = 0;
  let sumSq = 0;
  let zeroCrossings = 0;
  let prev = 0;
  let diffSumSq = 0;

  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const mono = 0.5 * (l + r);
    const absMax = Math.max(Math.abs(l), Math.abs(r));
    if (absMax > peak) peak = absMax;
    sumSq += mono * mono;
    if (i > 0) {
      if ((prev >= 0 && mono < 0) || (prev < 0 && mono >= 0)) zeroCrossings++;
      const d = mono - prev;
      diffSumSq += d * d;
    }
    prev = mono;
  }

  const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
  const peakDbfs = peak > 1e-6 ? Number((20 * Math.log10(peak)).toFixed(2)) : -120;
  const rmsDbfs = rms > 1e-6 ? Number((20 * Math.log10(rms)).toFixed(2)) : -120;
  const zcr = n > 1 ? Number((zeroCrossings / n).toFixed(5)) : 0;
  // Approximate spectral centroid via normalized derivative RMS (Hjorth mobility)
  const mobility = rms > 1e-6 && n > 1 ? Math.sqrt(diffSumSq / n) / rms : 0;
  const estCentroidHz = Math.round((mobility * sampleRate) / (2 * Math.PI));

  return {
    duration_sec: Number((n / sampleRate).toFixed(3)),
    sample_rate: sampleRate,
    peak: Number(peak.toFixed(4)),
    peak_dbfs: peakDbfs,
    rms_dbfs: rmsDbfs,
    zero_crossing_rate: zcr,
    est_spectral_centroid_hz: estCentroidHz,
    clipping: peak >= 0.995,
  };
}

function slugifyId(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

// ------------------------------------------------------------------ Headless WASM Engine Wrapper

export class TessellaRuntime {
  constructor() {
    this.ex = null;
    this.wasmBytes = null;
    this.masterVolume = 900;
    this.loadedSlotNames = ["STILL TIDE", "KOTO GARDEN", "", ""];
  }

  async ensureBooted() {
    if (this.ex) return;
    this.wasmBytes = fs.readFileSync(WASM_PATH);
    const { instance } = await WebAssembly.instantiate(this.wasmBytes, {});
    this.ex = instance.exports;
    this.ex._initialize();
    this.ex.web_nor_erase();
    this.ex.web_master(this.masterVolume);
    this.ex.web_boot();
    this.stepBlocks(4);
  }

  readCString(ptr) {
    const mem = new Uint8Array(this.ex.memory.buffer);
    let end = ptr;
    while (end < mem.length && mem[end] !== 0 && end - ptr < 32) end++;
    return Buffer.from(mem.subarray(ptr, end)).toString("ascii");
  }

  stepBlocks(count = 4, blockSize = 128) {
    for (let i = 0; i < count; i++) this.ex.web_render(blockSize);
  }

  readCatalog() {
    let catalog = [];
    if (fs.existsSync(TUNES_JSON_PATH)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(TUNES_JSON_PATH, "utf8"));
        catalog = Array.isArray(parsed.tunes) ? parsed.tunes : [];
      } catch {
        catalog = [];
      }
    }
    const knownFiles = new Set(catalog.map((t) => t.file));
    const result = catalog.map((t) => {
      const fullPath = path.join(DEMOS_DIR, t.file);
      const exists = fs.existsSync(fullPath);
      return {
        ...t,
        path: fullPath,
        bytes: exists ? fs.statSync(fullPath).size : 0,
        exists,
      };
    });
    if (fs.existsSync(DEMOS_DIR)) {
      for (const f of fs.readdirSync(DEMOS_DIR).sort()) {
        if (!f.endsWith(".tsp") || knownFiles.has(f)) continue;
        const fullPath = path.join(DEMOS_DIR, f);
        result.push({
          id: f.replace(/\.tsp$/i, ""),
          name: f.replace(/\.tsp$/i, "").toUpperCase(),
          file: f,
          collection: "Uncataloged",
          isCustom: true,
          path: fullPath,
          bytes: fs.statSync(fullPath).size,
          exists: true,
        });
      }
    }
    return result;
  }

  inspectState() {
    const st = this.ex.web_midi_state() >>> 0;
    const clockMode = st & 3;
    const midiOutMode = (st >>> 2) & 3;
    const clockOut = Boolean((st >>> 4) & 1);
    const playing = Boolean(this.ex.web_playing());
    const bpm = (st >>> 8) & 0x1FF;

    const tracks = [];
    for (let tr = 0; tr < 4; tr++) {
      const eng = this.readCString(this.ex.web_track_engine_name(tr));
      const modeIdx = this.ex.web_test_mode(tr) >>> 0;
      tracks.push({
        track: tr + 1,
        midi_channel: tr + 1,
        engine: eng,
        generator_mode: GEN_MODES[modeIdx % GEN_MODES.length] || `MODE_${modeIdx}`,
      });
    }

    return {
      playing,
      bpm,
      clock_source: clockMode ? "EXTERNAL" : "INTERNAL",
      midi_out_mode: MIDI_OUT_NAMES[midiOutMode] || "KEYS",
      clock_out_24ppqn: clockOut,
      master_volume: this.masterVolume,
      now_ms: this.ex.web_now_ms() >>> 0,
      sample_rate: this.ex.web_sample_rate() >>> 0,
      slots: {
        A: this.loadedSlotNames[0] || "(empty)",
        B: this.loadedSlotNames[1] || "(empty)",
        C: this.loadedSlotNames[2] || "(empty)",
        D: this.loadedSlotNames[3] || "(empty)",
      },
      tracks,
    };
  }

  resolveTunePath(tune) {
    if (!tune || typeof tune !== "string") throw new Error("Provide tune id or file path.");
    const direct = path.resolve(tune);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
      return { filePath: direct, label: path.basename(direct, ".tsp").toUpperCase() };
    }
    const cleanId = tune.replace(/\.tsp$/i, "").toLowerCase();
    const catalog = this.readCatalog();
    const match = catalog.find((t) => t.id.toLowerCase() === cleanId || t.name.toLowerCase() === tune.toLowerCase());
    if (match && match.exists) return { filePath: match.path, label: match.name };
    const demoCandidate = path.join(DEMOS_DIR, cleanId + ".tsp");
    if (fs.existsSync(demoCandidate)) return { filePath: demoCandidate, label: cleanId.toUpperCase() };
    throw new Error(`Tune not found: "${tune}". Call list_tunes to see available tune IDs.`);
  }

  async loadTune({ tune, slot = 0, autoplay = true }) {
    await this.ensureBooted();
    const slotIdx = Math.max(0, Math.min(3, slot | 0));
    const { filePath, label } = this.resolveTunePath(tune);
    const bytes = fs.readFileSync(filePath);
    const maxLen = this.ex.web_slot_buf_size() >>> 0;
    if (bytes.length > maxLen) throw new Error(`File exceeds TSP max size (${bytes.length} > ${maxLen}).`);

    new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), bytes.length).set(bytes);
    const rc = this.ex.web_slot_put(slotIdx, bytes.length);
    if (rc !== 0) throw new Error(`Invalid or unsupported .tsp file: ${filePath}`);
    this.loadedSlotNames[slotIdx] = label;

    if (slotIdx === 0) {
      // Load Slot A into active synth memory via web_demo()
      if (this.ex.web_playing()) {
        this.ex.web_demo();
        this.stepBlocks(8);
      }
      this.ex.web_demo();
      this.stepBlocks(8);
      if (!autoplay && this.ex.web_playing()) {
        this.ex.web_demo();
        this.stepBlocks(8);
      }
    }

    return {
      loaded: label,
      file: filePath,
      bytes: bytes.length,
      slot: "ABCD"[slotIdx],
      state: this.inspectState(),
    };
  }

  async saveTune({ slot = 0, output_path }) {
    await this.ensureBooted();
    const slotIdx = Math.max(0, Math.min(3, slot | 0));
    const len = this.ex.web_slot_get(slotIdx) >>> 0;
    if (len === 0) throw new Error(`Slot ${"ABCD"[slotIdx]} is empty.`);
    const data = Buffer.from(new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), len));
    const outPath = output_path
      ? path.resolve(output_path)
      : path.join(os.tmpdir(), `tessella_slot_${"ABCD"[slotIdx]}_${Date.now()}.tsp`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, data);
    return {
      slot: "ABCD"[slotIdx],
      output_path: outPath,
      bytes: data.length,
    };
  }

  composer() {
    if (!this.ex.web_song_new) throw new Error("This melodee.wasm has no compose exports: rebuild it from engine/tessella-engine-source.zip.");
    return (this._composer ||= new Composer(this.ex));
  }
  async listSounds() {
    await this.ensureBooted();
    return { sounds: this.composer().sounds() };
  }
  async findParams({ query = "" } = {}) {
    await this.ensureBooted();
    const found = this.composer().findParams(query);
    return { count: found.length, params: found.slice(0, 80) };
  }
  async setParams({ track = 0, params = {} } = {}) {
    await this.ensureBooted();
    const c = this.composer(), set = {};
    for (const [name, v] of Object.entries(params)) set[name] = c.set(name, Math.max(0, Math.min(3, track | 0)), v);
    return { track: `T${(track | 0) + 1}`, set };
  }
  // A whole song from a SONG SPEC (lib/tessella_compose.mjs): a new project, built, optionally played; the rest
  // (render_wav, render_stems_zip, save_tune, share_link) then works on it as on any song
  async composeSong({ spec, play = true, studio_url } = {}) {
    await this.ensureBooted();
    if (typeof spec === "string") spec = JSON.parse(spec);
    if (!spec || typeof spec !== "object") throw new Error("spec: a SONG SPEC object");
    const c = this.composer();
    const report = c.compose(spec);
    const n = this.ex.web_song_get();
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), n).slice();
    report.share_link = await songLink(bytes, studio_url || "https://stephenwil.github.io/tessella-showcase/sim/");
    report.tsp_bytes = n;
    if (play) { c.play(); this.stepBlocks(4); }
    report.playing = !!this.ex.web_playing();
    return report;
  }

  async resolveSongBytes({ tune, slot, share_link } = {}) {
    await this.ensureBooted();
    if (share_link !== undefined && share_link !== null && String(share_link).trim() !== "") {
      const raw = String(share_link).trim();
      const enc = songParam(raw) || raw;
      const bytes = await decodeSong(enc);
      return { bytes, source: "share_link", label: tspName(bytes) || "SHARED SONG" };
    }
    if (tune !== undefined && tune !== null && String(tune).trim() !== "") {
      const { filePath, label } = this.resolveTunePath(String(tune));
      const bytes = new Uint8Array(fs.readFileSync(filePath));
      return { bytes, source: `tune:${label}`, label };
    }
    if (slot !== undefined && slot !== null) {
      const slotIdx = Math.max(0, Math.min(3, slot | 0));
      const len = this.ex.web_slot_get(slotIdx) >>> 0;
      if (!len) throw new Error(`Slot ${"ABCD"[slotIdx]} is empty.`);
      const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), len).slice();
      return { bytes, source: `slot:${"ABCD"[slotIdx]}`, label: tspName(bytes) || this.loadedSlotNames[slotIdx] || `SLOT ${"ABCD"[slotIdx]}` };
    }
    if (!this.ex.web_song_get) throw new Error("This melodee.wasm predates web_song_get: rebuild it from engine/tessella-engine-source.zip.");
    const len = this.ex.web_song_get() >>> 0;
    if (!len) throw new Error("Could not capture the live song.");
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), len).slice();
    return { bytes, source: "live", label: tspName(bytes) || "LIVE SONG" };
  }

  // Reverse-engineer the live song, a saved slot (0..3), a share link, or any catalog tune / .tsp file into an editable
  // SONG SPEC (runs on a scratch engine instance so live playback and slots are untouched).
  async describeSong({ tune, slot, share_link, include_defaults = false } = {}) {
    const { bytes, source } = await this.resolveSongBytes({ tune, slot, share_link });
    const spec = await describeTsp(this.wasmBytes, bytes, { includeDefaults: !!include_defaults });
    return {
      source,
      name: spec.name || "(unnamed)",
      bytes: bytes.length,
      spec,
    };
  }

  // Deterministic cover (and optional wide banner) SVG drawn from the music on a scratch WASM engine.
  async renderThumbnail({ tune, slot, share_link, output_path, banner_path, include_banner = false, max_seconds = 32, size = 512, title } = {}) {
    const { bytes, source, label } = await this.resolveSongBytes({ tune, slot, share_link });
    const dur = Math.max(4, Math.min(60, Number(max_seconds) || 32));
    const px = Math.max(128, Math.min(2048, Math.round(Number(size) || 512)));
    const features = await analyzeTsp(bytes, { wasmBytes: this.wasmBytes, maxSeconds: dur });
    const stats = audioStats(features);
    const accent = accentColor(features);
    const resolvedTitle = String(title || tspName(bytes) || label || "TESSELLA").trim();
    const slug = slugifyId(resolvedTitle) || "tessella-tune";

    const cover = coverSvg(features, { size: px, title: resolvedTitle });
    const coverPath = output_path
      ? path.resolve(output_path)
      : path.join(os.tmpdir(), `tessella_cover_${slug}_${Date.now()}.svg`);
    fs.mkdirSync(path.dirname(coverPath), { recursive: true });
    fs.writeFileSync(coverPath, cover, "utf8");

    const out = {
      source,
      name: resolvedTitle,
      bpm: features.bpm,
      scale: features.scale,
      duration_sec: Number(features.seconds.toFixed(2)),
      accent,
      engines: features.engines,
      generators: features.generators,
      audio: stats,
      cover_path: coverPath,
      cover_bytes: Buffer.byteLength(cover, "utf8"),
      cover_size: px,
    };

    if (banner_path || include_banner) {
      const banner = bannerSvg(features, { title: resolvedTitle });
      const bPath = banner_path
        ? path.resolve(banner_path)
        : coverPath.replace(/(\.svg)?$/i, "-wide.svg");
      fs.mkdirSync(path.dirname(bPath), { recursive: true });
      fs.writeFileSync(bPath, banner, "utf8");
      out.banner_path = bPath;
      out.banner_bytes = Buffer.byteLength(banner, "utf8");
    }
    return out;
  }

  // Validate a song, render its deterministic cover & wide banner, build a tessella.tunes.v1 entry,
  // and write a ready-to-submit showcase bundle + pre-filled GitHub submission URL.
  async publishTune({
    tune,
    slot,
    share_link,
    id,
    name,
    author = "Community",
    genre = "Generative",
    desc = "",
    tags = [],
    knobs = "",
    licence = "CC BY 4.0",
    collection = "Community",
    output_dir,
    max_seconds = 32,
    studio_url,
  } = {}) {
    const { bytes, source, label } = await this.resolveSongBytes({ tune, slot, share_link });
    const dur = Math.max(4, Math.min(60, Number(max_seconds) || 32));
    const features = await analyzeTsp(bytes, { wasmBytes: this.wasmBytes, maxSeconds: dur });
    const stats = audioStats(features);
    if (!stats.audible) {
      throw new Error(`Tune appears silent (peak RMS ${stats.peak_rms}, ${stats.peak_dbfs} dBFS); refusing to publish.`);
    }

    const resolvedName = String(name || tspName(bytes) || label || "UNTITLED").trim().slice(0, 36);
    const slug = slugifyId(id || resolvedName);
    if (!slug) throw new Error("Could not derive a valid tune id (use letters or digits in id or name).");
    const cleanAuthor = String(author || "Community").trim().slice(0, 60);
    const cleanGenre = String(genre || "Generative").trim().slice(0, 60);
    const cleanLicence = String(licence || "CC BY 4.0").trim().slice(0, 40);
    const cleanCollection = String(collection || "Community").trim().slice(0, 32);
    const cleanDesc = String(desc || "").trim().slice(0, 360)
      || `4-track Tessella tune at ${features.bpm} BPM (${features.scale}) using ${[...new Set(features.engines.filter(Boolean))].join(", ")}.`;
    const cleanKnobs = String(knobs || "").trim().slice(0, 200)
      || "Shape timbre, filter and motion live with K1-K4 on HOME.";
    const rawTags = Array.isArray(tags) ? tags : String(tags || "").split(",");
    const cleanTags = [...new Set(rawTags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 8);
    if (cleanTags.length === 0) {
      cleanTags.push(...[...new Set([...features.engines, ...features.generators].map((s) => s.toLowerCase()).filter(Boolean))].slice(0, 4));
    }

    const accent = accentColor(features);
    const cover = coverSvg(features, { title: resolvedName });
    const banner = bannerSvg(features, { title: resolvedName });

    const tunesEntry = {
      id: slug,
      name: resolvedName,
      file: `${slug}.tsp`,
      author: cleanAuthor,
      collection: cleanCollection,
      isCustom: true,
      licence: cleanLicence,
      genre: cleanGenre,
      bpm: features.bpm,
      scale: features.scale,
      accent,
      engines: features.engines,
      generators: features.generators,
      tags: cleanTags,
      desc: cleanDesc,
      knobs: cleanKnobs,
      cover: `thumbs/${slug}.svg`,
      banner: `thumbs/${slug}-wide.svg`,
    };

    const shareUrl = await songLink(bytes, studio_url || "https://stephenwil.github.io/tessella-showcase/sim/");
    const publicStudioShare = await songLink(bytes, "https://stephenwil.github.io/tessella-showcase/sim/");

    const issueParams = new URLSearchParams({
      template: "submit-tune.yml",
      title: `[Tune] ${resolvedName}`,
      tune_title: resolvedName,
      author: cleanAuthor,
      genre: cleanGenre,
      desc: cleanDesc,
      tags: cleanTags.join(", "),
    });
    if (publicStudioShare.length <= 4500) issueParams.set("share_link", publicStudioShare);
    const issueUrl = `https://github.com/stephenwil/tessella-showcase/issues/new?${issueParams.toString()}`;

    const bundleDir = output_dir
      ? path.resolve(output_dir)
      : path.join(os.tmpdir(), `tessella_publish_${slug}_${Date.now()}`);
    const thumbsDir = path.join(bundleDir, "thumbs");
    fs.mkdirSync(thumbsDir, { recursive: true });

    const tspPath = path.join(bundleDir, `${slug}.tsp`);
    const coverPath = path.join(thumbsDir, `${slug}.svg`);
    const bannerPath = path.join(thumbsDir, `${slug}-wide.svg`);
    const entryPath = path.join(bundleDir, "tunes_entry.json");
    const summaryPath = path.join(bundleDir, "SUBMISSION.md");

    fs.writeFileSync(tspPath, bytes);
    fs.writeFileSync(coverPath, cover, "utf8");
    fs.writeFileSync(bannerPath, banner, "utf8");
    fs.writeFileSync(entryPath, JSON.stringify(tunesEntry, null, 2) + "\n", "utf8");

    const submissionMd = [
      `# ${resolvedName}`,
      "",
      `- **ID:** \`${slug}\``,
      `- **Author:** ${cleanAuthor}`,
      `- **Genre:** ${cleanGenre}`,
      `- **Tempo / Scale:** ${features.bpm} BPM · ${features.scale}`,
      `- **Engines:** ${features.engines.join(", ")}`,
      `- **Generators:** ${features.generators.join(", ")}`,
      `- **Licence:** ${cleanLicence}`,
      `- **Audio check:** audible (peak ${stats.peak_dbfs} dBFS, active tracks: ${stats.active_tracks.join(", ")})`,
      "",
      cleanDesc,
      "",
      "## Audition in Tessella Studio",
      publicStudioShare,
      "",
      "## Submit to tessella-showcase",
      `Open the pre-filled issue form: ${issueUrl}`,
      "",
    ].join("\n");
    fs.writeFileSync(summaryPath, submissionMd, "utf8");

    return {
      source,
      bundle_dir: bundleDir,
      files: {
        tsp: tspPath,
        cover: coverPath,
        banner: bannerPath,
        tunes_entry: entryPath,
        submission_md: summaryPath,
      },
      tsp_bytes: bytes.length,
      audio: stats,
      tunes_entry: tunesEntry,
      share_link: shareUrl,
      public_share_link: publicStudioShare,
      issue_url: issueUrl,
    };
  }

  // A link that plays the song in any browser (lib/share.js): the whole song in the URL, nothing uploaded.
  // No slot: the music as it is now (web_song_get, unsaved changes included); a slot: that slot's saved record.
  async shareLink({ slot, studio_url = "https://stephenwil.github.io/tessella-showcase/sim/" } = {}) {
    await this.ensureBooted();
    let len;
    if (slot === undefined || slot === null) {
      if (!this.ex.web_song_get) throw new Error("This melodee.wasm predates web_song_get: rebuild it from engine/tessella-engine-source.zip.");
      len = this.ex.web_song_get() >>> 0;
    } else {
      len = this.ex.web_slot_get(Math.max(0, Math.min(3, slot | 0))) >>> 0;
      if (!len) throw new Error(`Slot ${"ABCD"[Math.max(0, Math.min(3, slot | 0))]} is empty.`);
    }
    const bytes = new Uint8Array(this.ex.memory.buffer, this.ex.web_slot_buf(), len).slice();
    const url = await songLink(bytes, studio_url);
    return { name: tspName(bytes) || "(unnamed)", source: slot === undefined || slot === null ? "live" : "ABCD"[slot | 0], url, url_length: url.length };
  }

  async transport({ action, master_volume }) {
    await this.ensureBooted();
    if (typeof master_volume === "number" && Number.isFinite(master_volume)) {
      this.masterVolume = Math.max(0, Math.min(1023, Math.round(master_volume)));
      this.ex.web_master(this.masterVolume);
    }
    const act = (action || "").toLowerCase();
    if (act === "play" && !this.ex.web_playing()) {
      this.ex.web_buttons(1 << BUTTON_MAP.PLAY);
      this.stepBlocks(4);
      this.ex.web_buttons(0);
      this.stepBlocks(6);
    } else if (act === "stop" && this.ex.web_playing()) {
      this.ex.web_buttons(1 << BUTTON_MAP.PLAY);
      this.stepBlocks(4);
      this.ex.web_buttons(0);
      this.stepBlocks(6);
    } else if (act === "restart_slot_a") {
      if (this.ex.web_playing()) {
        this.ex.web_demo();
        this.stepBlocks(8);
      }
      this.ex.web_demo();
      this.stepBlocks(8);
    }
    return this.inspectState();
  }

  async panelAction({ buttons = [], encoders = [], keys = [], hold_ms = 60 }) {
    await this.ensureBooted();
    let btnMask = 0;
    for (const b of buttons) {
      const idx = typeof b === "number" ? b : BUTTON_MAP[String(b).toUpperCase()];
      if (idx === undefined || idx < 0 || idx > 13) throw new Error(`Unknown button: ${b}`);
      btnMask |= (1 << idx);
    }
    let keyMask = 0;
    for (const k of keys) {
      const idx = Number(k) | 0;
      if (idx < 0 || idx >= 27) throw new Error(`Key index out of range (0..26): ${k}`);
      keyMask |= (1 << idx);
    }
    for (const e of encoders) {
      const role = typeof e.encoder === "number" ? e.encoder : ENCODER_MAP[String(e.encoder).toUpperCase()];
      if (role === undefined || role < 0 || role > 6) throw new Error(`Unknown encoder: ${e.encoder}`);
      this.ex.web_enc(role, (e.delta | 0));
    }

    const blocks = Math.max(2, Math.min(200, Math.round((hold_ms * SAMPLE_RATE) / (1000 * 128))));
    if (btnMask) this.ex.web_buttons(btnMask);
    if (keyMask) this.ex.web_keys(keyMask);
    this.stepBlocks(blocks);
    if (btnMask) this.ex.web_buttons(0);
    if (keyMask) this.ex.web_keys(0);
    this.stepBlocks(4);

    return this.inspectState();
  }

  dispatchMidiEvent(ev) {
    const type = String(ev.type || "").toLowerCase();
    const ch = Math.max(0, Math.min(15, ((ev.channel ?? 1) | 0) - 1));
    if (type === "note_on") return this.ex.web_midi(0x90 | ch, (ev.note ?? 60) & 0x7F, (ev.velocity ?? 100) & 0x7F);
    if (type === "note_off") return this.ex.web_midi(0x80 | ch, (ev.note ?? 60) & 0x7F, 0);
    if (type === "cc") return this.ex.web_midi(0xB0 | ch, (ev.cc ?? 74) & 0x7F, (ev.value ?? 64) & 0x7F);
    if (type === "program_change") return this.ex.web_midi(0xC0 | ch, (ev.program ?? 0) & 0x7F, 0);
    if (type === "clock") return this.ex.web_midi(0xF8, 0, 0);
    if (type === "start") return this.ex.web_midi(0xFA, 0, 0);
    if (type === "continue") return this.ex.web_midi(0xFB, 0, 0);
    if (type === "stop") return this.ex.web_midi(0xFC, 0, 0);
    if (type === "raw") return this.ex.web_midi(ev.status & 0xFF, (ev.d1 ?? 0) & 0x7F, (ev.d2 ?? 0) & 0x7F);
    throw new Error(`Unsupported MIDI event type: ${ev.type}`);
  }

  drainMidiOut(maxCount = 256) {
    const out = [];
    while (this.ex.web_midi_out_avail() > 0 && out.length < maxCount) {
      const pkt = this.ex.web_midi_out_pop() >>> 0;
      const status = (pkt >>> 8) & 0xFF;
      const d1 = (pkt >>> 16) & 0x7F;
      const d2 = (pkt >>> 24) & 0x7F;
      out.push({ status: `0x${status.toString(16).toUpperCase().padStart(2, "0")}`, d1, d2 });
    }
    return out;
  }

  async sendMidi({ events = [], render_ms = 50, capture_midi_out = false }) {
    await this.ensureBooted();
    if (capture_midi_out) this.ex.web_midi_out_enable(1);
    for (const ev of events) this.dispatchMidiEvent(ev);
    const blocks = Math.max(1, Math.min(2000, Math.round((render_ms * SAMPLE_RATE) / (1000 * 128))));
    const captured = [];
    for (let i = 0; i < blocks; i++) {
      this.ex.web_render(128);
      if (capture_midi_out && captured.length < 256) {
        captured.push(...this.drainMidiOut(256 - captured.length));
      }
    }
    return {
      sent: events.length,
      captured_midi_out_count: captured.length,
      captured_midi_out: captured.slice(0, 64),
      state: this.inspectState(),
    };
  }

  async setMidiSync({ ext_clock, midi_out_enable, notes_mode, clock_out }) {
    await this.ensureBooted();
    if (typeof ext_clock === "boolean") this.ex.web_midi_clock_in(ext_clock ? 1 : 0);
    if (typeof midi_out_enable === "boolean") this.ex.web_midi_out_enable(midi_out_enable ? 1 : 0);
    if (notes_mode !== undefined || clock_out !== undefined) {
      const cur = this.ex.web_midi_state() >>> 0;
      const curMode = (cur >>> 2) & 3;
      const curClk = (cur >>> 4) & 1;
      const nextMode = notes_mode !== undefined
        ? (typeof notes_mode === "number" ? notes_mode : (MIDI_OUT_MODES[String(notes_mode).toUpperCase()] ?? curMode))
        : curMode;
      const nextClk = clock_out !== undefined ? (clock_out ? 1 : 0) : curClk;
      this.ex.web_midi_out_config(nextMode, nextClk);
    }
    this.stepBlocks(2);
    return this.inspectState();
  }

  async renderWav({ seconds = 4.0, output_path, schedule = [], autoplay = true }) {
    await this.ensureBooted();
    const dur = Math.max(0.25, Math.min(60, Number(seconds) || 4.0));
    if (autoplay && !this.ex.web_playing() && schedule.length === 0) {
      await this.transport({ action: "play" });
    }

    const totalFrames = Math.floor(dur * SAMPLE_RATE);
    const outL = new Float32Array(totalFrames);
    const outR = new Float32Array(totalFrames);
    const sorted = [...schedule].sort((a, b) => (a.time_sec || 0) - (b.time_sec || 0));
    let evIdx = 0;

    let pos = 0;
    while (pos < totalFrames) {
      const nowSec = pos / SAMPLE_RATE;
      while (evIdx < sorted.length && (sorted[evIdx].time_sec || 0) <= nowSec) {
        this.dispatchMidiEvent(sorted[evIdx++]);
      }
      const chunk = Math.min(128, totalFrames - pos);
      this.ex.web_render(chunk);
      outL.set(new Float32Array(this.ex.memory.buffer, this.ex.web_out_l(), chunk), pos);
      outR.set(new Float32Array(this.ex.memory.buffer, this.ex.web_out_r(), chunk), pos);
      pos += chunk;
    }

    const wavBuf = encodeStereoWav(outL, outR, SAMPLE_RATE);
    const outPath = output_path
      ? path.resolve(output_path)
      : path.join(os.tmpdir(), `tessella_render_${Date.now()}.wav`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, wavBuf);

    return {
      output_path: outPath,
      bytes: wavBuf.length,
      metrics: analyzeAudio(outL, outR, SAMPLE_RATE),
      state: this.inspectState(),
    };
  }

  async renderStemsZip({ seconds = 4.0, output_path, autoplay = true }) {
    await this.ensureBooted();
    const dur = Math.max(0.25, Math.min(60, Number(seconds) || 4.0));
    if (autoplay && !this.ex.web_playing()) {
      await this.transport({ action: "play" });
    }

    const totalFrames = Math.floor(dur * SAMPLE_RATE);
    const outL = new Float32Array(totalFrames);
    const outR = new Float32Array(totalFrames);
    const stems = [
      new Float32Array(totalFrames),
      new Float32Array(totalFrames),
      new Float32Array(totalFrames),
      new Float32Array(totalFrames),
    ];

    this.ex.web_stems_enable(1);
    let pos = 0;
    try {
      while (pos < totalFrames) {
        const chunk = Math.min(128, totalFrames - pos);
        this.ex.web_render(chunk);
        outL.set(new Float32Array(this.ex.memory.buffer, this.ex.web_out_l(), chunk), pos);
        outR.set(new Float32Array(this.ex.memory.buffer, this.ex.web_out_r(), chunk), pos);
        for (let tr = 0; tr < 4; tr++) {
          stems[tr].set(new Float32Array(this.ex.memory.buffer, this.ex.web_out_stem(tr), chunk), pos);
        }
        pos += chunk;
      }
    } finally {
      this.ex.web_stems_enable(0);
    }

    const entries = [{ name: "01_master_stereo.wav", data: encodeStereoWav(outL, outR, SAMPLE_RATE) }];
    const trackSummary = [];
    for (let tr = 0; tr < 4; tr++) {
      const eng = this.readCString(this.ex.web_track_engine_name(tr)).replace(/[^A-Za-z0-9_-]/g, "") || `T${tr + 1}`;
      const fileName = `0${tr + 2}_track${tr + 1}_${eng}.wav`;
      entries.push({ name: fileName, data: encodeMonoWav(stems[tr], SAMPLE_RATE) });
      const m = analyzeAudio(stems[tr], stems[tr], SAMPLE_RATE);
      trackSummary.push({ track: tr + 1, engine: eng, file: fileName, peak_dbfs: m.peak_dbfs, rms_dbfs: m.rms_dbfs });
    }

    const zipBuf = encodeZip(entries);
    const outPath = output_path
      ? path.resolve(output_path)
      : path.join(os.tmpdir(), `tessella_stems_${Date.now()}.zip`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, zipBuf);

    return {
      output_path: outPath,
      bytes: zipBuf.length,
      files: entries.map((e) => ({ name: e.name, bytes: e.data.length })),
      master_metrics: analyzeAudio(outL, outR, SAMPLE_RATE),
      stems: trackSummary,
    };
  }
}

// ------------------------------------------------------------------ MCP Tool Definitions

const TOOLS = [
  {
    name: "list_tunes",
    description: "List all curated Tessella generative tune carts (.tsp) with genre, BPM, scale, engines, generators, and file size.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "load_tune",
    description: "Load a .tsp tune cart by catalog ID (e.g. 'still-tide') or file path into Slot A-D (0-3) and optionally start playback.",
    inputSchema: {
      type: "object",
      properties: {
        tune: { type: "string", description: "Tune ID from list_tunes or path to a .tsp file." },
        slot: { type: "integer", minimum: 0, maximum: 3, default: 0, description: "Target slot index (0=A, 1=B, 2=C, 3=D)." },
        autoplay: { type: "boolean", default: true, description: "Start playback immediately when loading into Slot A." },
      },
      required: ["tune"],
    },
  },
  {
    name: "save_tune",
    description: "Export a project slot (0=A .. 3=D) from the running Tessella engine to a portable .tsp tune cart file on disk.",
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "integer", minimum: 0, maximum: 3, default: 0 },
        output_path: { type: "string", description: "Destination .tsp file path (defaults to /tmp)." },
      },
    },
  },
  {
    name: "compose_song",
    description: "Write a whole song on the real engine from a SONG SPEC: name, tempo, optional globals, up to 4 tracks (sound ENGINE/PRESET, optional root/scale/quantize, generator mode or { mode, ...settings } e.g. { mode: 'TURING', length: 16, prob: 25 } or { mode: 'MARKOV', leap: 30, density: 65 }, parameters by name, optional div, pattern banks A..H in step notation) and SONG rows. Step notation, one token per step: '.' rest, '-' tie, notes 'C4' 'Eb3' 'F#5' (C4 = MIDI 60), chords 'C4+E4+G4', drum lanes on DRUM tracks 'K S CP CH OH T RIM BELL' combined with '+'; suffixes '!' accent, '~' slide, '*2..*8' ratchet, '?50' chance, '@90' velocity. Up to 64 steps a bank. SONG rows: a bank letter per track then an optional repeat, e.g. 'AAAA x2'. Starts a new project. Returns a share link; then use render_wav / render_stems_zip / save_tune.",
    inputSchema: {
      type: "object",
      properties: {
        spec: {
          type: "object",
          description: "{ name, tempo, globals?: {PARAM: value}, tracks: [{ sound: 'FM6/BRASS', root?: 'D', scale?: 'MIN', quantize?: 'OFF', generator?: 'STEP' | { mode: 'TURING', length: 16, prob: 25 }, div?: '1/16', params?: {PARAM: value}, patterns?: { A: 'C4 - . E4 ...', B: { steps, div } } }], song?: ['AAAA x2', 'BBBB'] }",
        },
        play: { type: "boolean", default: true, description: "Start it (the SONG from its first row if it has rows)." },
        studio_url: { type: "string", description: "The Studio page the share link opens (default https://stephenwil.github.io/tessella-showcase/sim/)." },
      },
      required: ["spec"],
    },
  },
  {
    name: "describe_song",
    description: "Read a Tessella song back into an editable, round-trippable SONG SPEC (name, tempo, non-default globals, per-track sound, root/scale/quantize, generator & settings, non-default params, pattern banks in step notation, and SONG rows) so an agent can inspect, remix or edit it and pass it back to compose_song. Omit tune, slot and share_link to describe the live playing song (unsaved edits included); pass tune (catalog ID or .tsp path), slot (0..3), or share_link (#song=...) to inspect without disturbing playback.",
    inputSchema: {
      type: "object",
      properties: {
        tune: { type: "string", description: "Optional tune ID from list_tunes (e.g. 'still-tide', 'iron-comet') or path to a .tsp file." },
        slot: { type: "integer", minimum: 0, maximum: 3, description: "Optional saved slot index (0=A .. 3=D). Omit tune, slot and share_link for the live song." },
        share_link: { type: "string", description: "Optional Tessella #song=... share link (or raw encoded payload)." },
        include_defaults: { type: "boolean", default: false, description: "If true, include default parameter values too (default false: concise diff only)." },
      },
    },
  },
  {
    name: "list_sounds",
    description: "List every sound engine and its presets, as ENGINE/PRESET names for compose_song (e.g. 'FM6/BRASS', 'DRUM/909 KIT', 'ORACLE/SQUARE LEAD').",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "find_params",
    description: "Search the central parameters by name (e.g. 'LEVEL', 'GLIDE', 'FX', 'SCALE', 'TEMPO'): id, track or global, range, default, and value names. Use the names in compose_song and set_params.",
    inputSchema: { type: "object", properties: { query: { type: "string" } } },
  },
  {
    name: "set_params",
    description: "Set central parameters by name on a track (0..3; global parameters ignore it), e.g. { 'VOICE MODE': 'MONO', GLIDE: 10, LEVEL: 110 }. Values are numbers or value names; each is clamped to its range. Returns what each took.",
    inputSchema: {
      type: "object",
      properties: {
        track: { type: "integer", minimum: 0, maximum: 3, default: 0 },
        params: { type: "object", description: "{ NAME: value }" },
      },
      required: ["params"],
    },
  },
  {
    name: "share_link",
    description: "Make a share link that plays a Tessella song in any browser: the whole song is packed into the URL (#song=..., ~1.5 KB), nothing is uploaded. Without slot: the song as it is playing now, unsaved changes included; with slot 0..3: that slot's saved project.",
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "integer", minimum: 0, maximum: 3, description: "Omit for the live song." },
        studio_url: { type: "string", description: "The Studio page the link opens (default https://stephenwil.github.io/tessella-showcase/sim/; e.g. your own copy of the Studio)." },
      },
    },
  },
  {
    name: "inspect_state",
    description: "Inspect live Tessella WASM engine telemetry: playing status, BPM, clock sync mode, MIDI OUT settings, loaded slots, and all 4 tracks' active sound engine & generator mode.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "transport",
    description: "Control Tessella transport (play, stop, restart_slot_a) and optional master volume (0-1023).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["play", "stop", "restart_slot_a"] },
        master_volume: { type: "integer", minimum: 0, maximum: 1023 },
      },
    },
  },
  {
    name: "panel_action",
    description: "Press virtual panel buttons (FX, SCL, ENV, LFO, EDIT, GLO, HOME, SAVE, ARP, SEQ, PLAY, REC, OCT-, OCT+), turn encoders (SELECT, ALGO, PRESETS, K1-K4), or trigger virtual keys (0-26).",
    inputSchema: {
      type: "object",
      properties: {
        buttons: { type: "array", items: { type: "string" }, description: "Button names to press together." },
        encoders: {
          type: "array",
          items: {
            type: "object",
            properties: {
              encoder: { type: "string", description: "SELECT, ALGO, PRESETS, K1, K2, K3, or K4" },
              delta: { type: "integer", description: "Encoder detents (+ clockwise, - counter-clockwise)" },
            },
            required: ["encoder", "delta"],
          },
        },
        keys: { type: "array", items: { type: "integer", minimum: 0, maximum: 26 } },
        hold_ms: { type: "integer", minimum: 10, maximum: 2000, default: 60 },
      },
    },
  },
  {
    name: "send_midi",
    description: "Send MIDI channel voice or realtime messages (note_on, note_off, cc, program_change, clock, start, continue, stop) to Tessella and optionally capture emitted MIDI OUT packets.",
    inputSchema: {
      type: "object",
      properties: {
        events: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["note_on", "note_off", "cc", "program_change", "clock", "start", "continue", "stop", "raw"] },
              channel: { type: "integer", minimum: 1, maximum: 16, default: 1 },
              note: { type: "integer", minimum: 0, maximum: 127 },
              velocity: { type: "integer", minimum: 0, maximum: 127 },
              cc: { type: "integer", minimum: 0, maximum: 127 },
              value: { type: "integer", minimum: 0, maximum: 127 },
              program: { type: "integer", minimum: 0, maximum: 127 },
            },
            required: ["type"],
          },
        },
        render_ms: { type: "integer", minimum: 5, maximum: 5000, default: 50 },
        capture_midi_out: { type: "boolean", default: false },
      },
      required: ["events"],
    },
  },
  {
    name: "set_midi_sync",
    description: "Configure Tessella's bidirectional MIDI / Akai MPC sync settings (External MIDI Clock IN, MIDI OUT enable, Notes mode ALL/KEYS/OFF, and 24 PPQN Clock Out).",
    inputSchema: {
      type: "object",
      properties: {
        ext_clock: { type: "boolean" },
        midi_out_enable: { type: "boolean" },
        notes_mode: { type: "string", enum: ["ALL", "KEYS", "OFF"] },
        clock_out: { type: "boolean" },
      },
    },
  },
  {
    name: "render_wav",
    description: "Offline-render stereo 16-bit / 44.1 kHz PCM WAV audio from Tessella (with optional timed MIDI schedule) and return perceptual acoustic metrics (Peak dBFS, RMS dBFS, ZCR, Spectral Centroid, clipping).",
    inputSchema: {
      type: "object",
      properties: {
        seconds: { type: "number", minimum: 0.25, maximum: 60, default: 4.0 },
        output_path: { type: "string", description: "Destination .wav file path (defaults to /tmp)." },
        autoplay: { type: "boolean", default: true },
        schedule: {
          type: "array",
          description: "Optional timed MIDI events to fire during render.",
          items: {
            type: "object",
            properties: {
              time_sec: { type: "number", minimum: 0 },
              type: { type: "string", enum: ["note_on", "note_off", "cc", "program_change"] },
              channel: { type: "integer", minimum: 1, maximum: 16, default: 1 },
              note: { type: "integer", minimum: 0, maximum: 127 },
              velocity: { type: "integer", minimum: 0, maximum: 127 },
              cc: { type: "integer", minimum: 0, maximum: 127 },
              value: { type: "integer", minimum: 0, maximum: 127 },
            },
            required: ["time_sec", "type"],
          },
        },
      },
    },
  },
  {
    name: "render_stems_zip",
    description: "Offline-render 4 isolated pre-master track WAV stems (T1-T4) plus the stereo master mix into a single lossless CRC-32 .zip archive (ideal for Akai MPC & DAWs).",
    inputSchema: {
      type: "object",
      properties: {
        seconds: { type: "number", minimum: 0.25, maximum: 60, default: 4.0 },
        output_path: { type: "string", description: "Destination .zip file path (defaults to /tmp)." },
        autoplay: { type: "boolean", default: true },
      },
    },
  },
  {
    name: "render_thumbnail",
    description: "Render deterministic SVG cover art (and optional wide banner) drawn directly from a song's own audio on a scratch engine without disturbing live playback. Accepts tune (catalog ID or .tsp path), slot (0..3), share_link (#song=...), or omits all three for the live song.",
    inputSchema: {
      type: "object",
      properties: {
        tune: { type: "string", description: "Optional tune ID from list_tunes or path to a .tsp file." },
        slot: { type: "integer", minimum: 0, maximum: 3, description: "Optional saved slot index (0=A .. 3=D)." },
        share_link: { type: "string", description: "Optional Tessella #song=... share link." },
        output_path: { type: "string", description: "Destination .svg path for the square cover (defaults to /tmp)." },
        banner_path: { type: "string", description: "Optional destination .svg path for the wide 720x224 banner." },
        include_banner: { type: "boolean", default: false, description: "Also write a sibling <cover>-wide.svg banner when banner_path is omitted." },
        max_seconds: { type: "number", minimum: 4, maximum: 60, default: 32, description: "Maximum audio duration to analyze (default 32s)." },
        size: { type: "integer", minimum: 128, maximum: 2048, default: 512, description: "Square cover width/height in pixels (default 512)." },
        title: { type: "string", description: "Optional accessible title label embedded in the SVG." },
      },
    },
  },
  {
    name: "publish_tune",
    description: "Validate a Tessella song on melodee.wasm, verify it is audible, render its deterministic square cover & wide banner SVGs, generate a tessella.tunes.v1 catalog entry (default CC BY 4.0 licence), write a ready-to-submit bundle (.tsp, cover, banner, tunes_entry.json, SUBMISSION.md), and return a pre-filled tessella-showcase submission issue URL.",
    inputSchema: {
      type: "object",
      properties: {
        tune: { type: "string", description: "Optional tune ID or path to a .tsp file." },
        slot: { type: "integer", minimum: 0, maximum: 3, description: "Optional saved slot index (0=A .. 3=D)." },
        share_link: { type: "string", description: "Optional Tessella #song=... share link." },
        id: { type: "string", description: "Optional lowercase-kebab tune id (derived from name if omitted)." },
        name: { type: "string", description: "Display title (defaults to the song's embedded name)." },
        author: { type: "string", default: "Community", description: "Author name or GitHub handle (e.g. '@alice')." },
        genre: { type: "string", default: "Generative", description: "Short genre label (e.g. 'Ambient Dub', 'Chiptune')." },
        desc: { type: "string", description: "1-2 sentence description of the tune." },
        tags: { type: "array", items: { type: "string" }, description: "Up to 8 search tags." },
        knobs: { type: "string", description: "Short tip on live K1-K4 performance moves." },
        licence: { type: "string", default: "CC BY 4.0", description: "Tune licence (community submissions use CC BY 4.0)." },
        collection: { type: "string", default: "Community", description: "Collection badge label (default 'Community')." },
        output_dir: { type: "string", description: "Directory to write the bundle files (defaults to a /tmp folder)." },
        max_seconds: { type: "number", minimum: 4, maximum: 60, default: 32, description: "Maximum audio duration to analyze (default 32s)." },
        studio_url: { type: "string", description: "Studio URL for share_link (default https://stephenwil.github.io/tessella-showcase/sim/)." },
      },
    },
  },
];

const RESOURCES = [
  {
    uri: "tessella://tunes",
    name: "Tessella Curated Tune Carts",
    description: "JSON catalog of all curated Tessella .tsp generative tunes.",
    mimeType: "application/json",
  },
  {
    uri: "tessella://state",
    name: "Tessella Live Engine State",
    description: "Current WebAssembly DSP engine status, BPM, MIDI sync, slots, and 4 track engines/generators.",
    mimeType: "application/json",
  },
];

// ------------------------------------------------------------------ JSON-RPC 2.0 Dispatcher

const runtime = new TessellaRuntime();

async function handleRequest(msg) {
  const { id, method, params = {} } = msg;
  if (method === "initialize") {
    return {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {}, resources: {} },
      serverInfo: SERVER_INFO,
    };
  }
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: TOOLS };
  if (method === "resources/list") return { resources: RESOURCES };
  if (method === "resources/read") {
    const uri = params.uri;
    if (uri === "tessella://tunes") {
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(runtime.readCatalog(), null, 2) }] };
    }
    if (uri === "tessella://state") {
      await runtime.ensureBooted();
      return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(runtime.inspectState(), null, 2) }] };
    }
    throw Object.assign(new Error(`Unknown resource URI: ${uri}`), { code: -32602 });
  }
  if (method === "tools/call") {
    const { name, arguments: args = {} } = params;
    let payload;
    switch (name) {
      case "list_tunes":
        payload = { count: runtime.readCatalog().length, tunes: runtime.readCatalog() };
        break;
      case "load_tune":
        payload = await runtime.loadTune(args);
        break;
      case "save_tune":
        payload = await runtime.saveTune(args);
        break;
      case "inspect_state":
        await runtime.ensureBooted();
        payload = runtime.inspectState();
        break;
      case "compose_song":
        payload = await runtime.composeSong(args);
        break;
      case "describe_song":
        payload = await runtime.describeSong(args);
        break;
      case "list_sounds":
        payload = await runtime.listSounds();
        break;
      case "find_params":
        payload = await runtime.findParams(args);
        break;
      case "set_params":
        payload = await runtime.setParams(args);
        break;
      case "share_link":
        payload = await runtime.shareLink(args);
        break;
      case "transport":
        payload = await runtime.transport(args);
        break;
      case "panel_action":
        payload = await runtime.panelAction(args);
        break;
      case "send_midi":
        payload = await runtime.sendMidi(args);
        break;
      case "set_midi_sync":
        payload = await runtime.setMidiSync(args);
        break;
      case "render_wav":
        payload = await runtime.renderWav(args);
        break;
      case "render_stems_zip":
        payload = await runtime.renderStemsZip(args);
        break;
      case "render_thumbnail":
        payload = await runtime.renderThumbnail(args);
        break;
      case "publish_tune":
        payload = await runtime.publishTune(args);
        break;
      default:
        throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32601 });
    }
    return {
      content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  }
  throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
}

function sendJson(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function runSelfTest() {
  const catalog = runtime.readCatalog();
  const loaded = await runtime.loadTune({ tune: "still-tide", slot: 0, autoplay: true });
  const desc = await runtime.describeSong({});
  const thumb = await runtime.renderThumbnail({ max_seconds: 6, include_banner: true, output_path: path.join(os.tmpdir(), "tessella_mcp_selftest.svg") });
  const wav = await runtime.renderWav({ seconds: 1.5, output_path: path.join(os.tmpdir(), "tessella_mcp_selftest.wav") });
  const zip = await runtime.renderStemsZip({ seconds: 1.5, output_path: path.join(os.tmpdir(), "tessella_mcp_selftest_stems.zip") });
  const tsp = await runtime.saveTune({ slot: 0, output_path: path.join(os.tmpdir(), "tessella_mcp_selftest.tsp") });
  const fail = [];
  if (catalog.length === 0) fail.push("empty tune catalog");
  if (!(desc.spec && desc.spec.tracks && desc.spec.tracks.length === 4 && desc.spec.tempo > 0)) fail.push("describe_song did not return 4 tracks");
  if (!(thumb.cover_bytes > 1000 && thumb.banner_bytes > 1000 && thumb.audio.audible)) fail.push("render_thumbnail did not produce audible cover+banner");
  if (!(wav.metrics && wav.metrics.peak_dbfs > -60)) fail.push(`master WAV is silent (peak ${wav.metrics && wav.metrics.peak_dbfs} dBFS)`);
  if (!zip.stems || zip.stems.length !== 4) fail.push("stems ZIP does not hold 4 tracks");
  if (!(tsp.bytes > 0)) fail.push("saved .tsp is empty");
  if (fail.length) throw new Error(`self-test failed: ${fail.join("; ")}`);
  console.log(JSON.stringify({ ok: true, catalog_count: catalog.length, loaded: loaded.loaded, described_tempo: desc.spec.tempo, cover_bytes: thumb.cover_bytes, banner_bytes: thumb.banner_bytes, wav: wav.metrics, stems: zip.stems, saved_tsp_bytes: tsp.bytes }, null, 2));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log("Tessella Studio MCP Server (stdio JSON-RPC 2.0)\nUsage:\n  node mcp/tessella_mcp_server.mjs             # Start stdio MCP server\n  node mcp/tessella_mcp_server.mjs --self-test # Run headless WASM & stems smoke test");
    process.exit(0);
  }
  if (process.argv.includes("--self-test")) {
    runSelfTest().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
  } else {
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    // One engine, one queue: requests run strictly in arrival order, so a call never sees a
    // half-finished load or render from the call before it (replies keep their order too).
    let queue = Promise.resolve();
    rl.on("line", (line) => {
      queue = queue.then(() => handleLine(line));
    });
    async function handleLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch (err) {
        sendJson({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } });
        return;
      }
      // JSON-RPC notifications have no id and expect no reply
      if (msg.id === undefined) return;
      try {
        const result = await handleRequest(msg);
        sendJson({ jsonrpc: "2.0", id: msg.id, result });
      } catch (err) {
        sendJson({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: err.code || -32000, message: err.message || String(err) },
        });
      }
    }
  }
}
