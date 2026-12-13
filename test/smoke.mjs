#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// The kit, checked end to end:  node test/smoke.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Composer, describeTsp } from "../lib/tessella_compose.mjs";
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

// 2. the CLI: sounds, parameters, --describe, a WAV and a link to the public Studio
const sounds = run("bin/compose_song.mjs", "--sounds").stdout;
ok(["FM6", "ORACLE", "VA", "MACRO", "PRISM", "TRIO", "PHYS", "DRUM"].every((e) => new RegExp(`^${e}$`, "m").test(sounds)), "--sounds lists the eight engines");
ok(/^VOICE MODE\s+track\s+default POLY\s+POLY \| MONO \| LEG \| UNI$/m.test(run("bin/compose_song.mjs", "--params", "VOICE MODE").stdout),
  "--params shows a parameter's values");
ok(/^PAIR 1-2\s+global\s+default OFF\s+OFF \| DOUBLE \| SPLIT$/m.test(run("bin/compose_song.mjs", "--params", "PAIR").stdout),
  "--params shows track pairing modes (OFF | DOUBLE | SPLIT)");
const descOut = path.join(tmp, "cedar_desc.mjs");
const dRes = run("bin/compose_song.mjs", "--describe", "tunes/cedar-rain.tsp", "--out", descOut);
const dBuild = dRes.status === 0 ? run("bin/compose_song.mjs", descOut, "--seconds", "1") : { status: 1, stdout: "" };
ok(dRes.status === 0 && dBuild.status === 0 && dBuild.stdout.includes("[TURING]") && dBuild.stdout.includes("[MARKOV]"),
  "--describe turns tunes/cedar-rain.tsp back into a runnable song file");
const wav = path.join(tmp, "iron.wav");
const r = run("bin/compose_song.mjs", "songs/iron_comet.mjs", "--wav", wav, "--seconds", "3", "--link");
ok(r.status === 0 && fs.statSync(wav).size > 3 * 44100 * 4, "renders a WAV");
ok(r.stdout.includes(`${STUDIO}#song=`), "prints a link to the public Studio");
const peak = /peak (-?[\d.]+) dBFS/.exec(r.stdout);
ok(peak && +peak[1] > -20 && +peak[1] <= 0, `the mix is audible and not clipped (${peak && peak[1]} dBFS)`);

// 3. the README's example song, generator settings, and describeTsp() round-trip from code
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

  // Generator settings: STEP bassline under a TURING lead and EUCLID percussion
  const genSpec = {
    name: "GEN MIX", tempo: 112,
    tracks: [
      { sound: "FM6/SOLID BASS", root: "D", scale: "DOR", params: { "VOICE MODE": "MONO" },
        patterns: { A: "D2! . D3 . F2 . G2 . A2 . G2 . F2 . E2 ." } },
      { sound: "ORACLE/POLY BELLS", root: "D", scale: "DOR",
        generator: { mode: "TURING", length: 12, prob: 22, span: 2 }, div: "1/8",
        params: { LEVEL: 96, "EVOLVE EVERY": "4" } },
      { sound: "DRUM/808 KIT", generator: { mode: "EUCLID", steps: 16, pulses: 5, rotation: 2 } },
    ],
  };
  const gRep = c.compose(genSpec);
  const gLen = x.web_song_get();
  const gTsp = new Uint8Array(x.memory.buffer, x.web_slot_buf(), gLen).slice();
  const gDesc = await describeTsp(wasm, gTsp);
  ok(gRep.tracks[1].generator === "TURING" && gDesc.tracks.length === 3
    && gDesc.tracks[1].generator.mode === "TURING" && gDesc.tracks[1].generator.length === 12
    && gDesc.tracks[1].generator.prob === 22 && gDesc.tracks[1].div === "1/8"
    && gDesc.tracks[1].root === "D" && gDesc.tracks[1].scale === "DOR"
    && gDesc.tracks[2].generator.mode === "EUCLID" && gDesc.tracks[2].generator.pulses === 5,
    "generator settings (TURING/EUCLID + root/scale/div) compose and round-trip via describeTsp()");

  let threw = "";
  try { c.compose({ tracks: [{ sound: "FM6/NO SUCH SOUND" }] }); } catch (e) { threw = e.message; }
  ok(/no sound "FM6\/NO SUCH SOUND"/.test(threw), "a bad sound name is refused with its name");
  threw = "";
  try { c.compose({ tracks: [{ sound: "FM6/BRASS", generator: { mode: "TURING", bogey: 9 } }] }); } catch (e) { threw = e.message; }
  ok(/generator TURING: unknown setting "bogey"/.test(threw), "a bad generator setting is refused with its name");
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
ok(cat.length === 13 && cat.every((t) => fs.existsSync(path.join(ROOT, "tunes", t.file)) && fs.existsSync(path.join(ROOT, "tunes", t.cover))),
  "tunes.json: 13 tunes, each with its file and cover");

// 7. the MCP server: its self-test, then a session over stdio
{
  const st = run("mcp/tessella_mcp_server.mjs", "--self-test");
  ok(st.status === 0 && /"ok": true/.test(st.stdout), "MCP --self-test passes");
  const thumbOut = path.join(tmp, "mcp_cover.svg");
  const pubDir = path.join(tmp, "mcp_pub");
  const reqs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "compose_song", arguments: { spec: {
      name: "MCP TEST", tempo: 100, tracks: [
        { sound: "FM6/BRASS", patterns: { A: "C4 - E4 - G4 - C5 -" } },
        { sound: "ORACLE/POLY BELLS", root: "C", scale: "MAJ", generator: { mode: "MARKOV", leap: 30, density: 60 }, div: "1/8" },
      ] } } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "describe_song", arguments: {} } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "describe_song", arguments: { tune: "iron-comet" } } },
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "render_thumbnail", arguments: { include_banner: true, max_seconds: 6, output_path: thumbOut } } },
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "publish_tune", arguments: { name: "Night Ferry", author: "@smoke", genre: "Ambient", max_seconds: 6, output_dir: pubDir } } },
  ];
  const s = spawnSync(process.execPath, ["mcp/tessella_mcp_server.mjs"], { cwd: ROOT, encoding: "utf8",
    input: reqs.map((q) => JSON.stringify(q)).join("\n") + "\n" });
  const replies = Object.fromEntries(s.stdout.trim().split("\n").map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  ok(replies[1] && replies[1].result && replies[1].result.serverInfo, "MCP initialize");
  ok(replies[2] && replies[2].result.tools.length === 18, `MCP lists 18 tools (${replies[2] && replies[2].result.tools.length})`);
  const text = replies[3] && replies[3].result && JSON.stringify(replies[3].result);
  ok(text && !replies[3].result.isError && text.includes(`${STUDIO}#song=`), "MCP compose_song returns a link to the public Studio");
  const liveDesc = replies[4] && replies[4].result && replies[4].result.structuredContent;
  ok(liveDesc && liveDesc.source === "live" && liveDesc.spec.name === "MCP TEST"
    && liveDesc.spec.tracks[1].generator.mode === "MARKOV" && liveDesc.spec.tracks[1].generator.leap === 30,
    "MCP describe_song reads the live composed song back with generator settings");
  const icDesc = replies[5] && replies[5].result && replies[5].result.structuredContent;
  ok(icDesc && icDesc.source === "tune:IRON COMET" && icDesc.spec.tempo === 150 && icDesc.spec.song.length === 7,
    "MCP describe_song describes a catalog tune (iron-comet) with SONG rows");
  const thumbRes = replies[6] && replies[6].result && replies[6].result.structuredContent;
  ok(thumbRes && thumbRes.audio.audible && fs.existsSync(thumbOut) && fs.existsSync(thumbRes.banner_path)
    && fs.readFileSync(thumbOut, "utf8").startsWith("<svg"),
    "MCP render_thumbnail writes deterministic cover and wide banner SVGs");
  const pubRes = replies[7] && replies[7].result && replies[7].result.structuredContent;
  ok(pubRes && pubRes.tunes_entry.id === "night-ferry" && pubRes.tunes_entry.licence === "CC BY 4.0"
    && pubRes.issue_url.includes("template=submit-tune.yml")
    && fs.existsSync(pubRes.files.tsp) && fs.existsSync(pubRes.files.cover)
    && fs.existsSync(pubRes.files.banner) && fs.existsSync(pubRes.files.tunes_entry),
    "MCP publish_tune writes showcase bundle (.tsp, cover, banner, entry) + pre-filled issue URL");
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
