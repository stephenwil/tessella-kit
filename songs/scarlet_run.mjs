// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// SCARLET RUN: an original night-drive synthwave piece for Tessella, written with the compose tools
// (lib/tessella_compose.mjs) to show the VA engine and track pairing. A minor, 104 BPM.
// Build it:  node bin/compose_song.mjs songs/scarlet_run.mjs --tsp ... --wav ... --link
//
// Every pitched sound is VA: T1 SCARLET LEAD and T2 SUPER SAW are paired in SPLIT, so T2 plays whatever T1 plays
// (its own pattern stays empty) and the two sit hard left and hard right: one tune, two timbres, wide.
// T3 a rolling ACID BASS, T4 the 808 kit.
//
// Form (each bank is 4 bars of 16ths): intro (bass + drums)  verse x2  chorus x2  verse  chorus x2  ending (1 bar)
// Harmony: verse Am | F | C | G   chorus F | G | Em | Am (the classic "rise and land" of the genre)

const join = (...bars) => bars.join(" | ");
const rest = (n) => Array(n).fill(".").join(" ");

// bass: 8th-note pulse, the octave on the off-beats; root, octave
const pulse = (r, o) => `${r}! . ${r} . ${o} . ${r} . ${r} . ${r} . ${o} . ${r} ${o}`;
// .. the intro: the same pulse, quieter and shorter on the off-beats
const soft = (r, o) => `${r}@90 . ${r}@70 . ${o}@80 . ${r}@70 . ${r}@90 . ${r}@70 . ${o}@80 . ${r}@70 .`;

const drums = {
  verse: "K+CH! . CH . S+CH . CH . K+CH . CH K S+CH . CH CH",
  verseFill: "K+CH! . CH . S+CH . CH . K+CH . S S S*2 S*2 S*4 S*4!",
  chorus: "K+CH! CH OH CH S+CH CH OH CH K+CH CH OH K S+CH CH OH CH",
  chorusFill: "K+CH! CH OH CH S+CH CH OH CH K+S . T . T T S*2 S*4!",
  intro1: "K . . . K . . . K . . . K . . .",
  intro2: "K . CH . K . CH . K . CH . K . CH CH",
  introRoll: "K . CH . K . CH . S . S . S*2 S*2 S*4 S*4!",
};

export default {
  name: "SCARLET RUN",
  tempo: 104,
  globals: {
    "FX MODE": "SPLIT",                                   // a send per effect: FX SEND -> reverb, FX SEND 2 -> echo
                                                          // (CHAIN would run the reverb into the mono echo: no stereo)
    "PAIR 1-2": "SPLIT",                                  // T1 hard left, T2 hard right, T2 mirrors T1
    "SEND FX 1 TYPE": "REVERB", "SEND FX 1 RATE": 100, "SEND FX 1 CHARACTER": 90,
    "SEND FX 2 TYPE": "ECHO", "SEND FX 2 RATE": 64, "SEND FX 2 CHARACTER": 42,
    "FX RETURN": 120,
  },
  tracks: [
    { // T1: the lead (left)
      sound: "VA/SCARLET LEAD",
      params: { LEVEL: 110, "VOICE MODE": "LEG", GLIDE: 4, "FX SEND": 80, "FX SEND 2": 30, "PATTERN GATE": 105 },
      patterns: {
        // verse: a call that climbs and settles, over Am | F | C | G
        A: join(
          "E5! - - - C5 - D5 - E5 - - - G5 - E5 -",
          "F5 - - - E5 - C5 - A4 - - - - - C5 -",
          "E5! - - - D5 - C5 - G5 - - - E5 - D5 -",
          "D5 - - - - - B4 - D5 - - - - - - -"),
        // chorus: an octave of lift, over F | G | Em | Am, landing home on A
        B: join(
          "A5! - - - G5 - A5 - C6 - - - A5 - G5 -",
          "G5! - - - F5 - G5 - B5 - - - D6 - - -",
          "E5! - - - G5 - B5 - E6 - - - D6 - B5 -",
          "C6! - - - - - B5 - A5 - - - - - - -"),
        E: "A5! - - - - - - - - - - - - - - -",
        H: rest(64),                                       // (4 bars: a SONG row lasts as long as T1's bank)
      },
    },
    { // T2: the double (right): its own pattern stays silent, PAIR 1-2 feeds it T1's notes
      sound: "VA/SUPER SAW",
      params: { LEVEL: 113, "VOICE MODE": "MONO", "FX SEND": 80, "PATTERN GATE": 105 },
      patterns: { H: rest(16) },
    },
    { // T3: bass
      sound: "VA/ACID BASS",
      params: { LEVEL: 114, "VOICE MODE": "MONO", "PATTERN GATE": 70 },
      patterns: {
        A: join(pulse("A1", "A2"), pulse("F1", "F2"), pulse("C2", "C3"), pulse("G1", "G2")),
        B: join(pulse("F1", "F2"), pulse("G1", "G2"), pulse("E1", "E2"), pulse("A1", "A2")),
        C: join(soft("A1", "A2"), soft("A1", "A2"), soft("F1", "F2"), pulse("G1", "G2")),
        E: "A1! - - - - - - - - - - - - - - -",
      },
    },
    { // T4: drums
      sound: "DRUM/808 KIT",
      params: { LEVEL: 104, "FX SEND": 30 },
      patterns: {
        A: join(drums.verse, drums.verse, drums.verse, drums.verseFill),
        B: join(drums.chorus, drums.chorus, drums.chorus, drums.chorusFill),
        C: join(drums.intro1, drums.intro1, drums.intro2, drums.introRoll),
        E: "K+CP+OH! . . . . . . . . . . . . . . .",
      },
    },
  ],
  // lead double bass drums (a bank letter each), then repeats
  song: [
    "HHCC",       // intro: bass and drums only
    "AHAA x2",    // verse
    "BHBB x2",    // chorus
    "AHAA",       // verse
    "BHBB x2",    // chorus
    "EHEE",       // ending: one bar on A
  ],
};
