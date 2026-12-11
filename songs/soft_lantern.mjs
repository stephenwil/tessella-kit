// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// SOFT LANTERN: an original lullaby for falling asleep to, written with the compose tools
// (lib/tessella_compose.mjs). F major, 60 BPM, no drums: a slow TRIO pad, a low hum, a FM6 music-box bell
// melody and a gentle harp. It thins out as it goes and ends on one long chord, so it fades you out.
// Build it:  node bin/compose_song.mjs songs/soft_lantern.mjs --tsp ... --wav ... --link
//
// Every bank is 8 bars (32 s): pad and hum in quarter notes, bell and harp in eighths.
// Harmony, one chord per two bars (a slow, rocking pace):
//   theme  Fmaj7 | Dm9 | Bbmaj7 | Csus2-C        answer  Am7 | Dm7 | Gm7 | Csus2-C (leads home to F)
// Form: pad alone, pad + harp, theme x2, answer, theme, thinning x2, the last chord.

const join = (...parts) => parts.join(" | ");
const hold = (chord, n) => [chord, ...Array(n - 1).fill("-")].join(" ");
const rest = (n) => Array(n).fill(".").join(" ");
const q = (steps) => ({ steps, div: "1/4" });
const e = (steps) => ({ steps, div: "1/8" });

// pad chords (8 quarter steps = 2 bars each)
const P = {
  F: "F3+A3+C4+E4", Dm: "D3+F3+A3+E4", Bb: "Bb2+D3+F3+A3", Csus: "C3+G3+C4+D4", C: "C3+E3+G3+C4",
  Am: "A2+E3+G3+C4", Dm7: "D3+F3+A3+C4", Gm: "G2+D3+F3+Bb3",
};
const padTheme = join(hold(P.F, 8), hold(P.Dm, 8), hold(P.Bb, 8), hold(P.Csus, 4), hold(P.C, 4));
const padAnswer = join(hold(P.Am, 8), hold(P.Dm7, 8), hold(P.Gm, 8), hold(P.Csus, 4), hold(P.C, 4));

// the hum: one low root per chord
const humTheme = join(hold("F2", 8), hold("D2", 8), hold("Bb1", 8), hold("C2", 8));
const humAnswer = join(hold("A1", 8), hold("D2", 8), hold("G1", 8), hold("C2", 8));

// harp: a slow broken chord over each two bars (16 eighths), soft, a few notes left to chance
const harpFig = (a, b, c, d, chance = "") =>
  `${a}@70 . ${b}@60 . ${c}@64${chance} . . . ${d}@58 . ${c}@54${chance} . . . . .`;
const harpTheme = join(harpFig("F3", "C4", "A4", "E4"), harpFig("D3", "A3", "F4", "E4"),
                       harpFig("Bb2", "F3", "D4", "A4"), harpFig("C3", "G3", "E4", "D4"));
const harpAnswer = join(harpFig("A2", "E3", "C4", "G4"), harpFig("D3", "A3", "F4", "C4"),
                        harpFig("G2", "D3", "Bb3", "F4"), harpFig("C3", "G3", "E4", "C4"));
const harpThin = join(harpFig("F3", "C4", "A4", "E4", "?60"), harpFig("D3", "A3", "F4", "E4", "?50"),
                      harpFig("Bb2", "F3", "D4", "A4", "?40"), harpFig("C3", "G3", "E4", "D4", "?30"));

// the bell melody: a music-box tune, mostly steps, long notes, falling at the end of each phrase
const bellTheme = join(
  "A4@84 - - - C5@78 - - - G4@72 - - - F4@70 - - -",
  "A4@80 - - - F4@70 - D5@82 - C5@74 - - - - - - -",
  "D5@80 - - - C5@74 - Bb4@70 - A4@68 - - - F4@64 - - -",
  "G4@76 - - - A4@72 - G4@66 - E4@62 - - - - - - -");
const bellAnswer = join(
  "E5@80 - - - C5@72 - - - A4@68 - - - - - - -",
  "F5@82 - - - E5@76 - D5@72 - A4@64 - - - - - - -",
  "D5@78 - - - Bb4@70 - - - G4@64 - A4@66 - Bb4@68 - - -",
  "C5@74 - - - - - - - G4@64 - - - E4@58 - - -");
// .. thinning: a few far-apart notes, quieter each time
const bellThin = join(
  "C5@66 - - - - - - - . . . . . . . .",
  "A4@60 - - - - - - - . . . . . . . .",
  ". . . . . . . . F4@56 - - - - - - -",
  ". . . . . . . . E4@50 - - - - - - -");
const bellLast = "A5@54 - - - - - - - " + rest(56);

export default {
  name: "SOFT LANTERN",
  tempo: 60,
  globals: {
    "FX MODE": "SPLIT",                                   // a send per effect: FX SEND -> echo, FX SEND 2 -> reverb
                                                          // (in CHAIN, FX SEND 2 was ignored: no reverb reached the mix)
    "SEND FX 1 TYPE": "ECHO", "SEND FX 1 RATE": 40, "SEND FX 1 CHARACTER": 40,
    "SEND FX 2 TYPE": "REVERB", "SEND FX 2 CHARACTER": 115,
    "FX RETURN": 100,
  },
  tracks: [
    { // T1: the pad, slow in and slow out
      sound: "TRIO/SOFT PAD",
      params: { LEVEL: 78, "ENV ATTACK": 95, "ENV RELEASE": 105, "STEREO SPREAD": 90, "FX SEND 2": 70, "PATTERN GATE": 127 },
      patterns: {
        A: q(padTheme), B: q(padTheme), C: q(padAnswer),
        E: q(hold(P.F + "@56", 32)),
      },
    },
    { // T2: the hum, a soft low root under the pad
      sound: "FM6/DEEP PAD",
      params: { LEVEL: 108, "VOICE MODE": "MONO", "ENV ATTACK": 80, "ENV RELEASE": 100, "FX SEND 2": 30, "PATTERN GATE": 127 },
      patterns: {
        A: q(humTheme), B: q(humTheme), C: q(humAnswer),
        E: q(hold("F2@56", 32)),
        H: q(rest(32)),
      },
    },
    { // T3: the music-box bell
      sound: "FM6/ZEN BELL",
      params: { LEVEL: 122, PAN: 12, "FX SEND": 45, "FX SEND 2": 75, "PATTERN GATE": 127 },
      patterns: {
        B: e(bellTheme), C: e(bellAnswer), D: e(bellThin), E: e(bellLast),
        H: e(rest(64)),
      },
    },
    { // T4: the harp
      sound: "PHYS/HARP",
      params: { LEVEL: 127, PAN: -18, "FX SEND": 20, "FX SEND 2": 65, "PATTERN GATE": 127 },
      patterns: {
        A: e(harpTheme), B: e(harpTheme), C: e(harpAnswer), D: e(harpThin),
        E: e("F2+C3+A3@40 " + rest(63)),
        H: e(rest(64)),
      },
    },
  ],
  // pad hum bell harp (a bank letter each)
  song: [
    "AHHH",       // the pad alone
    "AAHA",       // the hum and the harp come in
    "BBBB x2",    // the bell tune
    "CCCC",       // the answer
    "BBBB",       // the tune once more
    "BBDD",       // thinning: the bell far apart, the harp half there
    "AHDD",       // thinner still
    "EEEE",       // the last chord, left to ring
  ],
};
