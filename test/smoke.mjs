#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// The kit, checked end to end:  node test/smoke.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Composer } from "../lib/tessella_compose.mjs";
import { encodeSong, decodeSong, songLink, songParam, tspName } from "../lib/share.js";
import { analyzeTsp, coverSvg } from "../lib/tessella_thumbnail.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STUDIO = "https://stephenwil.github.io/tessella-showcase/sim/";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tessella-kit-"));
let fails = 0, n = 0;
const ok = (cond, what) => { n++; if (cond) console.log(`ok   ${what}`); else { fails++; console.log(`FAIL ${what}`); } };
const run = (...args) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8" });
const wasm = fs.readFileSync(path.join(ROOT, "engine/melodee.wasm"));
const boot = async () => {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const x = instance.exports;
  x._initialize(); x.web_nor_erase(); x.web_boot();
  return x;
};
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// 1. every song file builds exactly the tune the kit ships
for (const f of fs.readdirSync(path.join(ROOT, "songs")).filter((f) => f.endsWith(".mjs")).sort()) {
  const id = f.replace(/\.mjs$/, "").replace(/_/g, "-");
  const out = path.join(tmp, `${id}.tsp`);
  const r = run("bin/compose_song.mjs", `songs/${f}`, "--tsp", out, "--seconds", "1");
  ok(r.status === 0 && same(fs.readFileSync(out), fs.readFileSync(path.join(ROOT, "tunes", `${id}.tsp`))),
    `songs/${f} builds tunes/${id}.tsp byte for byte`);
}

// 2. the CLI: sounds, parameters, a WAV and a link to the public Studio
const sounds = run("bin/compose_song.mjs", "--sounds").stdout;
ok(["FM6", "ORACLE", "TRIO", "PHYS", "DRUM"].every((e) => new RegExp(`^${e}$`, "m").test(sounds)), "--sounds lists the five engines");
ok(/^VOICE MODE\s+track\s+default POLY\s+POLY \| MONO \| LEG \| UNI$/m.test(run("bin/compose_song.mjs", "--params", "VOICE MODE").stdout),
  "--params shows a parameter's values");
const wav = path.join(tmp, "iron.wav");
const r = run("bin/compose_song.mjs", "songs/iron_comet.mjs", "--wav", wav, "--seconds", "3", "--link");
ok(r.status === 0 && fs.statSync(wav).size > 3 * 44100 * 4, "renders a WAV");
ok(r.stdout.includes(`${STUDIO}#song=`), "prints a link to the public Studio");
const peak = /peak (-?[\d.]+) dBFS/.exec(r.stdout);
ok(peak && +peak[1] > -20 && +peak[1] <= 0, `the mix is audible and not clipped (${peak && peak[1]} dBFS)`);

// 3. the README's example song, from code
{
  const x = await boot();
  const c = new Composer(x);
  const rep = c.compose({
    name: "FIRST LIGHT", tempo: 120,
    tracks: [
      { sound: "DRUM/909 KIT", patterns: { A: "K+CH . CH . S+CH . CH . K+CH . CH K S+CH . CH CH" } },
      { sound: "FM6/SOLID BASS", params: { "VOICE MODE": "MONO" }, patterns: { A: "C2! . C3 . C2 . Eb2 . F2 . . . G2 . Bb1 ." } },
    ],
    song: ["AA x4"],
  });
  ok(rep.song_rows === 1 && rep.tracks[1].sound === "FM6/SOLID BASS", "the README example composes");
  const len = x.web_song_get();
  const tsp = new Uint8Array(x.memory.buffer, x.web_slot_buf(), len).slice();
  const link = await songLink(tsp, STUDIO);
  ok(tspName(tsp) === "FIRST LIGHT" && same(await decodeSong(songParam(link)), tsp), "its share link holds the song exactly");
  let threw = "";
  try { c.compose({ tracks: [{ sound: "FM6/NO SUCH SOUND" }] }); } catch (e) { threw = e.message; }
  ok(/no sound "FM6\/NO SUCH SOUND"/.test(threw), "a bad sound name is refused with its name");
  threw = "";
  try { c.compose({ tracks: [{ sound: "FM6/BRASS", patterns: { A: "C4 Q9 ." } }] }); } catch (e) { threw = e.message; }
  ok(/T1 A step 2: cannot read step "Q9"/.test(threw), "a bad step says where it is");
}

// 4. share links refuse what is not a song
let bad = false;
try { await encodeSong(new Uint8Array(32)); } catch { bad = true; }
ok(bad, "share links refuse bytes that are not a song");

// 5. a cover from the music
{
  const f = await analyzeTsp(fs.readFileSync(path.join(ROOT, "tunes/soft-lantern.tsp")), { wasmBytes: wasm, maxSeconds: 8 });
  const svg = coverSvg(f, { title: "SOFT LANTERN" });
  ok(svg.startsWith("<svg") && svg.includes("SOFT LANTERN"), "draws a cover from a song");
}

// 6. the catalog: every tune and cover is there
const cat = JSON.parse(fs.readFileSync(path.join(ROOT, "tunes/tunes.json"), "utf8")).tunes;
ok(cat.length === 11 && cat.every((t) => fs.existsSync(path.join(ROOT, "tunes", t.file)) && fs.existsSync(path.join(ROOT, "tunes", t.cover))),
  "tunes.json: 11 tunes, each with its file and cover");

// 7. the MCP server: its self-test, then a session over stdio
{
  const st = run("mcp/tessella_mcp_server.mjs", "--self-test");
  ok(st.status === 0 && /"ok": true/.test(st.stdout), "MCP --self-test passes");
  const reqs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "compose_song", arguments: { spec: {
      name: "MCP TEST", tempo: 100, tracks: [{ sound: "FM6/BRASS", patterns: { A: "C4 - E4 - G4 - C5 -" } }] } } } },
  ];
  const s = spawnSync(process.execPath, ["mcp/tessella_mcp_server.mjs"], { cwd: ROOT, encoding: "utf8",
    input: reqs.map((q) => JSON.stringify(q)).join("\n") + "\n" });
  const replies = Object.fromEntries(s.stdout.trim().split("\n").map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  ok(replies[1] && replies[1].result && replies[1].result.serverInfo, "MCP initialize");
  ok(replies[2] && replies[2].result.tools.length === 15, `MCP lists 15 tools (${replies[2] && replies[2].result.tools.length})`);
  const text = replies[3] && replies[3].result && JSON.stringify(replies[3].result);
  ok(text && !replies[3].result.isError && text.includes(`${STUDIO}#song=`), "MCP compose_song returns a link to the public Studio");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
