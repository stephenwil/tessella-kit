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
    // ... T2, T3, T4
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
| `tracks[i].params` | track parameters: `LEVEL`, `PAN`, `FX SEND`, `VOICE MODE`, `GLIDE`, `PATTERN GATE`, ... A number, or one of the parameter's value names (`"MONO"`) |
| `tracks[i].patterns` | banks `A`..`H`: a string of steps, or `{ steps, div }` |
| `tracks[i].div` | the step length for all its banks (default `1/16`): `1/4 1/8 1/16 1/32 8T 16T 1/2 1/1 2BAR 4BAR` |
| `tracks[i].generator` | how the track makes notes (default `STEP`: play the steps as written) |
| `song` | up to 16 rows; each is a bank letter per track, then an optional repeat `x2`..`x16`. `"AB"` is short for `"ABBB"` (the last letter fills the rest) |

Without `song`, the tracks loop bank A.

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

## Errors

A bad sound name, parameter, value, token or SONG row stops the build with a message that says which track, bank and
step it was. Sounds and rows are checked before anything changes.
