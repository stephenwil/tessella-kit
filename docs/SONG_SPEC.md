# SONG SPEC

A song for Tessella written as data. `bin/compose_song.mjs` reads it from a song file (a module whose default export
is the spec), the MCP tool `compose_song` takes it as JSON, and `Composer.compose(spec)` in
[`lib/tessella_compose.mjs`](../lib/tessella_compose.mjs) builds it on the engine.

```js
export default {
  name: "STARFALL",                    // the first 12 characters, in capitals, are kept
  tempo: 148,                          // BPM
  globals: { "SEND FX 2 TYPE": "REVERB", "FX RETURN": 90 },   // global parameters, by name
  tracks: [                            // up to 4: T1..T4
    {
      sound: "DRUM/909 KIT",           // ENGINE/PRESET (--sounds lists them); leave out to keep the track's sound
      params: { LEVEL: 110, "FX SEND 2": 30 },                // track parameters, by name (--params lists them)
      patterns: {                      // banks A..H
        A: "K+CH . CH . S+CH . CH CH",                      // one token per step, up to 64 steps
        B: { steps: "K . . K S . . .", div: "1/8" },        // or with its own step length
      },
    },
    {
      sound: "FM6/SOLID BASS",
      root: "D", scale: "MIN",         // key & scale (root: 0..11 or C..B; scale: --params SCALE)
      params: { "VOICE MODE": "MONO" },
      patterns: { A: "D2! . D3 . F2 . G2 . A2 . G2 . F2 . E2 ." },
    },
    {
      sound: "ORACLE/POLY BELLS",
      root: "D", scale: "MIN",
      generator: { mode: "TURING", length: 8, prob: 20, span: 2 },  // generative lead over the STEP bass
      div: "1/8",
      params: { LEVEL: 95, "FX SEND 2": 65 },
    },
    // ... up to T4
  ],
  song: ["AAAA x2", "BBBB", "ABAB x4"],                    // the SONG: rows played in order, then it stops
};
```

## The parts

| Key | Meaning |
| --- | --- |
| `name` | the song's name |
| `tempo` | beats per minute |
| `globals` | parameters for the whole song: tempo, the send effects (`SEND FX 1 TYPE`, `SEND FX 2 CHARACTER`, ...), `FX RETURN` |
| `tracks[i].sound` | the sound, as `ENGINE/PRESET`, e.g. `FM6/BRASS`; just the preset name works when only one engine has it |
| `tracks[i].root` | key root: `0..11` or note name (`"C"`, `"D"`, `"Eb"`, `"F#"`, ...) |
| `tracks[i].scale` | scale name from `--params SCALE`, e.g. `"MAJ"`, `"MIN"`, `"DOR"`, `"MPEN"`, `"YO"`, `"KUMOI"` |
| `tracks[i].quantize` | scale quantizer (`"OFF"`, `"SNAP"`, `"WHITE"`, `"ALL"`, `"MPC"`, `"CHRD"`, `"HARM"`) |
| `tracks[i].generator` | how the track makes notes: `"STEP"` (default), another mode name (`"TURING"`, `"MARKOV"`, `"EUCLID"`, `"ATLAS"`, `"CHORD"`, `"AWAKE"`, `"BOUNCE"`, `"MORPH"`, `"POLY"`, `"QUAD"`, `"CONSTL"`, `"SERIES"`, `"ANSWER"`), or `{ mode, ...settings }` |
| `tracks[i].div` | step length for all its banks, or for a generative track with no `patterns` (default `1/16`): `1/4 1/8 1/16 1/32 8T 16T 1/2 1/1 2BAR 4BAR` |
| `tracks[i].params` | track parameters: `LEVEL`, `PAN`, `FX SEND`, `VOICE MODE`, `GLIDE`, `PATTERN GATE`, `EVOLVE EVERY`, `FORM`, ... A number, or one of the parameter's value names (`"MONO"`, `"4"`) |
| `tracks[i].patterns` | banks `A`..`H`: a string of steps, or `{ steps, div }` |
| `song` | up to 16 rows; each is a bank letter per track, then an optional repeat `x2`..`x16`. `"AB"` is short for `"ABBB"` (the last letter fills the rest) |

**Send effects: use `"FX MODE": "SPLIT"` for separate sends.** In the default `CHAIN` mode every track has one
send (`FX SEND`), and it runs through SEND FX 1, 2 and 3 in a row: `FX SEND 2` and `FX SEND 3` do nothing, and a
`REVERB` before an `ECHO` comes out mono and faint (the echo has one channel). With `"FX MODE": "SPLIT"` in
`globals`, `FX SEND` feeds SEND FX 1, `FX SEND 2` feeds SEND FX 2 and so on, each in stereo. `compose()` warns
about both traps. For width, a `CHORUS` insert (`"FX 1 TYPE": "CHORUS", "FX 1 MIX": 96`) suits pads and strings.

**A row lasts as long as T1's bank.** The sequencer moves to the next row when T1's bank ends, so if T1 rests while
the others play a 4-bar intro, give T1 a 4-bar bank of rests (`. . .` × 64), not a 1-bar one, or the intro is cut to one
bar. The compose tools warn about this (`warnings` in the report, `warning:` lines from the CLI).

Without `song`, the tracks loop bank A (and generative tracks run continuously).

## Generator settings

Pass `generator` as a mode name or as `{ mode, ...settings }`. Each setting maps to the mode's parameters (`TURING LENGTH` -> `length`, `MARKOV DENSITY` -> `density`, `EUCLID PULSES` -> `pulses`, `CONSTELLATION DENS` -> `dens`, `ANSWER MODE` -> `answer_mode`, etc. — lowercase with `_`):

```js
{ sound: "FM6/TINE EP",   root: "D", scale: "DOR", generator: { mode: "TURING", length: 12, prob: 18, span: 2 }, div: "1/8" }
{ sound: "ORACLE/FLUTE",  root: "D", scale: "DOR", generator: { mode: "MARKOV", leap: 25, density: 55, span: 2 }, div: "1/4" }
{ sound: "DRUM/808 KIT",                           generator: { mode: "EUCLID", steps: 16, pulses: 5, rotation: 2 } }
{ sound: "DRUM/909 KIT",                           generator: { mode: "ATLAS", x: 140, y: 90, density: 60, hat: 90, part4: "CLAP" } }
{ sound: "TRIO/WARM PAD", root: "D", scale: "DOR", generator: { mode: "CHORD", prog: "2-5-1", bars: 2, hit: "HOLD" }, div: "1/2" }
```

Cross-cutting track parameters like `EVOLVE EVERY`, `EVOLVE AMOUNT`, `EVOLVE ROLL`, `FORM`, `TWEAK DROP`, `NOTE LENGTH` can go in `params` (or inside `generator` by full name). Run `node bin/compose_song.mjs --params <MODE>` to inspect every setting and range.

## Step notation

One token per step, separated by spaces. `|` is ignored, so you can use it to mark the bars.

| Token | Meaning |
| --- | --- |
| `.` | rest |
| `-` | hold the note before for one more step |
| `C4` `Eb3` `F#5` `60` | a note (`C4` is middle C, MIDI 60) |
| `C4+E4+G4` | up to 4 notes at once |
| `K` `S` `CP` `CH` `OH` `T` `RIM` `BELL` | DRUM track lanes: kick, snare, clap, closed hat, open hat, tom, rim, bell. Combine them: `K+CH` |

Suffixes go after a note or a hit, in any order:

| Suffix | Meaning |
| --- | --- |
| `!` | accent (louder) |
| `~` | slide into the next step |
| `*2` .. `*8` | ratchet: repeat the hit 2..8 times within the step |
| `?50` | play this step only 50 % of the time |
| `@90` | velocity 1..127 (100 by default, 120 with an accent) |

So `C5!~` is an accented C that slides into the next note, and `S*4!` is a loud snare roll.

## Patterns and bars

At `1/16`, 16 steps make a bar of 4/4, and a bank holds up to 64 steps (4 bars). Build longer lines in
JavaScript: [`songs/iron_comet.mjs`](../songs/iron_comet.mjs) joins bars with small helpers (a bass figure for each
chord, arpeggios that follow the chords) and spreads the piece over banks A..E with an intro, verses, choruses, a
bridge and an ending.

## Reading an existing `.tsp` back into a SONG SPEC

Any `.tsp` song (including generative classics or songs edited in the Studio) can be turned back into an editable song file:

```bash
node bin/compose_song.mjs --describe tunes/cedar-rain.tsp --out cedar_remix.mjs
node bin/compose_song.mjs cedar_remix.mjs --wav remix.wav --link
```

Pass `--json` for raw JSON, or `--all` to include default parameters. From code, use `describeTsp(wasmBytes, tspBytes)`
or `Composer.describe()`; from an AI agent, call the `describe_song` MCP tool.

## Errors

A bad sound name, generator setting, parameter, value, token or SONG row stops the build with a message that says which
track, bank and step it was. Sounds, parameters, generator settings and rows are checked before anything changes.
