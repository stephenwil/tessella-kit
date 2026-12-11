// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// AFTERGLOW SIGNAL: an original FM-led cinematic dance track for Tessella.
// D minor, 95 BPM: a bright FM pluck ostinato, saw bass, sync lead and a gradual electronic beat.
// Build: node bin/compose_song.mjs songs/afterglow_signal.mjs --tsp afterglow-signal.tsp --wav afterglow-signal.wav
//
// The four-bar harmony is Dm | Gm | Bb | A. The melody and arrangement are original.
// Form: exposed pluck, a gradual build, two synth-led drops, a stripped break, and a quiet ending.

const join = (...bars) => bars.join(" | ");
const hold = (chord, n) => [chord, ...Array(n - 1).fill("-")].join(" ");
const eighths = (steps) => ({ steps, div: "1/8" });
const quarters = (steps) => ({ steps, div: "1/4" });
const rest = (n) => Array(n).fill(".").join(" ");

const piano = {
  Dm: "D4 A4 D5 F5 A4 D5 F5 A4",
  Gm: "G3 D4 G4 Bb4 D4 G4 Bb4 D4",
  Bb: "Bb3 F4 Bb4 D5 F4 Bb4 D5 F4",
  A: "A3 E4 A4 C#5 E4 A4 C#5 E4",
};
const pianoFour = () => eighths(join(piano.Dm, piano.Gm, piano.Bb, piano.A));
const bassBar = (root, fifth, octave) => `${root}! - ${fifth} - ${root} - ${octave} -`;
const kickBar = "K! . . . S . . . K . . . S . . .";
const buildBar = "K! . . . . . CH . K . . . S . CH .";
const dropBar = "K+CH! CH CH CH S+CH CH CH CH K+CH CH OH CH S+CH CH OH CH";
const sparseBar = "K! . . . . . . . . . . . S . . .";

const harmony = {
  Dm: ["D2", "A2", "D3"],
  Gm: ["G1", "D2", "G2"],
  Bb: ["Bb1", "F2", "Bb2"],
  A: ["A1", "E2", "A2"],
};
const bass = (chord) => bassBar(...harmony[chord]);
const lead = {
  Dm: "D5! A4 D5 F5 A5! F5 D5 A4",
  Gm: "D5 G4 D5 G5 Bb5! G5 D5 Bb4",
  Bb: "F5 D5 F5 Bb5 D6! Bb5 F5 D5",
  A: "E5 C#5 E5 A5 C#6! A5 E5 C#5",
};

export default {
  name: "AFTERGLOW SIGNAL",
  tempo: 95,
  globals: {
    "FX MODE": "SPLIT",                                   // a send per effect: FX SEND -> echo, FX SEND 2 -> reverb
                                                          // (in CHAIN, FX SEND 2 was ignored: no reverb reached the mix)
    "SEND FX 1 TYPE": "ECHO", "SEND FX 1 RATE": 52, "SEND FX 1 CHARACTER": 34,
    "SEND FX 2 TYPE": "REVERB", "SEND FX 2 CHARACTER": 78,
    "FX RETURN": 88,
  },
  tracks: [
    { // T1: short FM plucks make the repeating arpeggio bright and percussive
      sound: "FM6/PLUCK",
      params: { LEVEL: 112, "FX SEND": 24, "FX SEND 2": 48, "PATTERN GATE": 58 },
      patterns: {
        A: pianoFour(),
        B: eighths(join(piano.Dm, piano.Gm, piano.Bb, piano.A)),
        C: pianoFour(),
        D: eighths(join(piano.Dm, piano.Gm, piano.Bb, piano.A)),
        E: eighths(join(piano.Dm, piano.Gm, piano.Bb, piano.A)),
        F: eighths(piano.Dm),
      },
    },
    { // T2: saw bass waits for the build, then anchors each chord
      sound: "FM6/SAW BASS",
      params: { LEVEL: 112, "VOICE MODE": "MONO", "PATTERN GATE": 80 },
      patterns: {
        A: eighths(rest(32)),
        B: eighths(join("D2! - A2 - D3 - A2 -", "G1! - D2 - G2 - D2 -",
          "Bb1! - F2 - Bb2 - F2 -", "A1! - E2 - A2 - E2 -")),
        C: eighths(join(bass("Dm"), bass("Gm"), bass("Bb"), bass("A"))),
        D: eighths(rest(32)),
        E: eighths(join(bass("Dm"), bass("Gm"), bass("Bb"), bass("A"))),
        F: eighths("D2! - - - - - - -"),
      },
    },
    { // T3: punchier 909 beat grows from a pulse into a broad dance rhythm
      sound: "DRUM/909 KIT",
      params: { LEVEL: 100 },
      patterns: {
        A: rest(64),
        B: join(rest(16), buildBar, buildBar, "K! . . . S . CH . K . . . S S S S"),
        C: join(dropBar, dropBar, dropBar, "K+CH! CH OH CH S+CH CH CH CH K+CH CH OH CH S S S S"),
        D: join(sparseBar, rest(16), sparseBar, rest(16)),
        E: join(dropBar, dropBar, dropBar, "K+CH! CH OH CH S+CH CH OH CH K+CH CH OH CH S*2 S*2 S*2 S*4!"),
        F: "K! - - - . . . . . . . . . . . .",
      },
    },
    { // T4: the resonant filter envelope adds a squelchy acid response to every hook note
      sound: "ORACLE/ACID LINE",
      params: { LEVEL: 127, GLIDE: 18, PAN: 8, "FX SEND": 24, "FX SEND 2": 34, "PATTERN GATE": 68 },
      patterns: {
        A: eighths(rest(32)),
        B: eighths(join(rest(8), lead.Dm, lead.Gm, lead.Bb)),
        C: eighths(join(lead.Dm, lead.Gm, lead.Bb, lead.A)),
        D: eighths(join("F4 - - - . . . .", "D4 - - - . . . .",
          "F4 - - - . . . .", "E4 - - - . . . .")),
        E: eighths(join(lead.Dm, lead.Gm, lead.Bb, lead.A)),
        F: eighths("D5 - - - . . . ."),
      },
    },
  ],
  song: [
    "AAAA",       // piano ostinato alone
    "BBBB",       // bass, beat and a hint of the vocal-like hook
    "CCCC x2",    // first full melodic chorus
    "DDDD",       // stripped piano and voice break
    "EEEE x2",    // final chorus
    "FFFF",       // quiet one-bar close
  ],
};
