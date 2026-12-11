// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// VELVET HOURS: an original dark synth-pop piece for Tessella, written with the compose tools
// (lib/tessella_compose.mjs). G minor, 112 BPM. It borrows only the broad traits of late-80s synth-pop (a driving
// eighth-note bass, four-on-the-floor drums, string-machine chords, a sparse plucked lead with echo); the melody,
// chords and arrangement are its own.
// Build it:  node bin/compose_song.mjs songs/velvet_hours.mjs --tsp ... --wav ... --link
//
// T1 a plucked-string lead (PHYS, like a clean guitar through an echo), T2 string-machine chords (VA AIR STRINGS),
// T3 an eighth-note VA sub bass, T4 the 909 kit.
//
// Form (each bank is 4 bars of 16ths): intro  verse x2  chorus x2  break (lead + strings)  verse  chorus x2  ending (1 bar)
// Harmony: verse Gm | Eb | Bb | F   chorus Cm | Gm | Eb | D (the D major pulls back home to G minor)

const join = (...bars) => bars.join(" | ");
const rest = (n) => Array(n).fill(".").join(" ");
const hold = (chord, vel = "") => `${chord}${vel} ${Array(15).fill("-").join(" ")}`;   // one chord for a whole bar

// bass: straight eighths on the root, the octave on beat 2's and 4's off-beat
const eighths = (r, o) => `${r}! . ${r} . ${r} . ${o} . ${r} . ${r} . ${o} . ${r} .`;
const quiet = (r) => `${r}@80 . . . ${r}@70 . . . ${r}@80 . . . ${r}@70 . . .`;

const GM = "G3+Bb3+D4", EB = "G3+Bb3+Eb4", BB = "F3+Bb3+D4", F = "F3+A3+C4";
const CM = "G3+C4+Eb4", D = "F#3+A3+D4";

const drums = {
  verse: "K+CH! . CH . K+S+CH . CH . K+CH . CH . K+S+CH . CH CH",
  verseFill: "K+CH! . CH . K+S+CH . CH . K+S . S . S*2 S*2 S*4 S*4!",
  chorus: "K+CH! CH CH CH K+S+CP+CH CH CH CH K+CH CH CH OH K+S+CP+CH CH CH CH",
  chorusFill: "K+CH! CH CH CH K+S+CP+CH CH CH CH K+T . T . T T S*2 S*4!",
  intro: "K . . . K . . . K . . . K . . .",
  introBuild: "K . CH . K . CH . K . CH . K . CH CH",
  introRoll: "K . CH . K . CH . S . S . S*2 S*2 S*4 S*4!",
};

export default {
  name: "VELVET HOURS",
  tempo: 112,
  globals: {
    "FX MODE": "SPLIT",                                   // a send per effect: FX SEND -> reverb, FX SEND 2 -> echo
                                                          // (CHAIN would run the reverb into the mono echo: no stereo)
    "SEND FX 1 TYPE": "REVERB", "SEND FX 1 RATE": 100, "SEND FX 1 CHARACTER": 96,
    "SEND FX 2 TYPE": "ECHO", "SEND FX 2 RATE": 64, "SEND FX 2 CHARACTER": 50,
    "FX RETURN": 120,
  },
  tracks: [
    { // T1: the plucked lead, sparse, with a long echo tail
      sound: "PHYS/PLUCK",
      params: { LEVEL: 108, "VOICE MODE": "MONO", "FX SEND": 90, "FX SEND 2": 48 },
      patterns: {
        // verse over Gm | Eb | Bb | F: short phrases with room for the echo to answer
        A: join(
          "D5! - - - . . Bb4 - C5 - D5 - . . . .",
          "Eb5 - - - D5 - C5 - Bb4 - - - . . G4 -",
          "F5! - - - . . D5 - Eb5 - F5 - . . D5 -",
          "C5 - - - - - - - A4 - - - . . . ."),
        // chorus over Cm | Gm | Eb | D: higher, longer notes, ending on the D major's F#
        B: join(
          "G5! - - - Eb5 - - - C5 - Eb5 - G5 - - -",
          "F5 - - - D5 - - - Bb4 - - - . . D5 -",
          "Eb5! - - - G5 - - - Bb5 - - - G5 - Eb5 -",
          "F#5 - - - - - - - A5 - - - F#5 - D5 -"),
        // break: a few held notes over the strings alone
        D: join(
          "D5 - - - - - - - . . . . . . . .",
          "G5 - - - - - - - . . . . Eb5 - D5 -",
          "D5 - - - - - - - . . . . . . . .",
          "C5 - - - - - - - A4 - - - - - - -"),
        E: "G4! - - - - - - - - - - - - - - -",
        H: rest(64),                                       // (4 bars: a SONG row lasts as long as T1's bank)
      },
    },
    { // T2: string-machine chords, slow to swell and slow to fade
      sound: "VA/AIR STRINGS",
      params: { LEVEL: 112, "VOICE MODE": "POLY", "ENV ATTACK": 48, "ENV RELEASE": 80, "FX SEND": 90,
                "FX 1 TYPE": "CHORUS", "FX 1 MIX": 96 },
      patterns: {
        A: join(hold(GM), hold(EB), hold(BB), hold(F)),
        B: join(hold(CM, "!"), hold(GM), hold(EB, "!"), hold(D)),
        C: join(hold(GM, "@80"), hold(EB, "@80"), hold(BB, "@90"), hold(F, "@90")),
        E: hold("G3+Bb3+D4+G4"),
      },
    },
    { // T3: the driving eighth-note bass
      sound: "VA/SUB BASS",
      params: { LEVEL: 112, "VOICE MODE": "MONO", "PATTERN GATE": 60 },
      patterns: {
        A: join(eighths("G1", "G2"), eighths("Eb2", "Eb3"), eighths("Bb1", "Bb2"), eighths("F1", "F2")),
        B: join(eighths("C2", "C3"), eighths("G1", "G2"), eighths("Eb2", "Eb3"), eighths("D2", "D3")),
        C: join(quiet("G1"), quiet("Eb2"), eighths("Bb1", "Bb2"), eighths("F1", "F2")),
        E: "G1! - - - - - - - - - - - - - - -",
        H: rest(16),
      },
    },
    { // T4: drums
      sound: "DRUM/909 KIT",
      params: { LEVEL: 104, "FX SEND": 30 },
      patterns: {
        A: join(drums.verse, drums.verse, drums.verse, drums.verseFill),
        B: join(drums.chorus, drums.chorus, drums.chorus, drums.chorusFill),
        C: join(drums.intro, drums.intro, drums.introBuild, drums.introRoll),
        E: "K+CP+OH! . . . . . . . . . . . . . . .",
        H: rest(16),
      },
    },
  ],
  // lead strings bass drums (a bank letter each), then repeats
  song: [
    "HCCC",       // intro: strings, bass and drums build
    "AAAA x2",    // verse
    "BBBB x2",    // chorus
    "DAHH",       // break: the lead over the strings alone
    "AAAA",       // verse
    "BBBB x2",    // chorus
    "EEEE",       // ending: one bar on G minor
  ],
};
