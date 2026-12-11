// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// IRON COMET: an original late-80s arcade shoot-'em-up style piece for Tessella, written with the compose tools
// (lib/tessella_compose.mjs). D minor, 150 BPM; 909 drums, a galloping FM bass, bright 16th arpeggios and an FM
// brass lead. Build it:  node bin/compose_song.mjs songs/iron_comet.mjs --tsp ... --wav ... --link
//
// Form (each bank is 4 bars of 16ths):
//   intro (drums build, bass + arps)  verse x2  chorus x2  bridge (half time)  verse  chorus x2  ending (1 bar)
// Harmony: verse Dm | Bb | C | Dm   chorus Gm | Bb | C | A (the major V pulls back home)   bridge Bb | C | Dm | Dm

const bar = (s) => s.trim().split(/\s+/);
const join = (...bars) => bars.map((b) => (Array.isArray(b) ? b.join(" ") : b)).join(" | ");
const rest = (n) => Array(n).fill(".").join(" ");

// chords: arpeggio tones (octave 4) and the bass root
const CH = {
  Dm: { tones: ["D4", "F4", "A4"], root: "D2", hi: "D3" },
  Bb: { tones: ["Bb3", "D4", "F4"], root: "Bb1", hi: "Bb2" },
  C: { tones: ["C4", "E4", "G4"], root: "C2", hi: "C3" },
  Gm: { tones: ["G3", "Bb3", "D4"], root: "G1", hi: "G2" },
  A: { tones: ["A3", "C#4", "E4"], root: "A1", hi: "A2" },
};
const up = (n, oct) => n.replace(/(-?\d)$/, (d) => String(+d + oct));

// bass: a galloping octave figure, accent on the one
const gallop = (c) => { const r = CH[c].root, o = CH[c].hi; return `${r}! . ${o} . ${r} ${r} ${o} . ${r} . ${o} . ${r} ${r} ${o} ${r}`; };
// .. the bridge: long roots, a push into the next bar
const long = (c) => { const r = CH[c].root, o = CH[c].hi; return `${r}! - - - - - - - ${o} - - - ${r} - ${r} ${o}`; };
// arps: up and back over two octaves (16ths); the chorus an octave up and accented on the beat
const arp = (c, oct = 0, acc = false) => {
  const [a, b, d] = CH[c].tones.map((n) => up(n, oct));
  const seq = [a, b, d, up(a, 1), up(b, 1), up(a, 1), d, b];
  return [...seq, ...seq].map((n, i) => (acc && i % 4 === 0 ? n + "!" : n)).join(" ");
};
// .. the bridge: 8ths, with air
const arp8 = (c) => { const [a, b, d] = CH[c].tones; return `${a} . ${d} . ${up(a, 1)} . ${d} . ${b} . ${d} . ${up(a, 1)} . ${up(b, 1)} .`; };

const drums = {
  verse: "K+CH! . CH . S+CH . CH K K+CH . CH . S+CH . CH CH",
  verseFill: "K+CH! . CH . S+CH . CH K K+CH . S . S S T T",
  chorus: "K+CH! CH OH CH K+S CH OH CH K+CH CH OH K K+S CH OH CH",
  chorusFill: "K+CH! CH OH CH K+S CH OH CH K+S . S S T*2 T*2 S*2 S*4!",
  half: "K+CH! . CH . CH . CH . S+CH . CH . CH . CH .",
  roll: "K+CH! . CH . CH . CH . S S S S S*2 S*2 S*4 S*4!",
  intro1: "K . . . K . . . K . . . K . . .",
  intro2: "K+CH . CH . K+CH . CH . K+CH . CH . K+CH . CH CH",
  introRoll: "K+CH . CH . S . S . S S S S S*2 S*2 S*4 S*4!",
};

export default {
  name: "IRON COMET",
  tempo: 150,
  globals: {
    "FX MODE": "SPLIT",                                   // a send per effect: FX SEND -> echo, FX SEND 2 -> reverb
                                                          // (in CHAIN, FX SEND 2 was ignored: no reverb reached the mix)
    "SEND FX 1 TYPE": "ECHO", "SEND FX 1 RATE": 70, "SEND FX 1 CHARACTER": 50,
    "SEND FX 2 TYPE": "REVERB", "SEND FX 2 CHARACTER": 70,
    "FX RETURN": 90,
  },
  tracks: [
    { // T1: drums
      sound: "DRUM/909 KIT",
      params: { LEVEL: 103 },
      patterns: {
        A: join(drums.verse, drums.verse, drums.verse, drums.verseFill),
        B: join(drums.chorus, drums.chorus, drums.chorus, drums.chorusFill),
        C: join(drums.half, drums.half, drums.half, drums.roll),
        D: join(drums.intro1, drums.intro1, drums.intro2, drums.introRoll),
        E: "K+CP+OH! . . . . . . . . . . . . . . .",
      },
    },
    { // T2: bass
      sound: "FM6/SOLID BASS",
      params: { LEVEL: 120, "VOICE MODE": "MONO", "PATTERN GATE": 80 },
      patterns: {
        A: join(gallop("Dm"), gallop("Bb"), gallop("C"), gallop("Dm")),
        B: join(gallop("Gm"), gallop("Bb"), gallop("C"), gallop("A")),
        C: join(long("Bb"), long("C"), long("Dm"), gallop("Dm")),
        E: "D2! - - - - - - - - - - - - - - -",
      },
    },
    { // T3: arpeggios
      sound: "ORACLE/SEQ BLIP",
      params: { LEVEL: 117, PAN: -14, "FX SEND 2": 30, "PATTERN GATE": 50 },
      patterns: {
        A: join(arp("Dm"), arp("Bb"), arp("C"), arp("Dm")),
        B: join(arp("Gm", 1, true), arp("Bb", 1, true), arp("C", 1, true), arp("A", 1, true)),
        C: join(arp8("Bb"), arp8("C"), arp8("Dm"), arp("Dm")),
        E: "D4+F4+A4+D5! - - - - - - - - - - - - - - -",
      },
    },
    { // T4: lead
      sound: "FM6/BRASS",
      params: { LEVEL: 119, PAN: 10, "VOICE MODE": "LEG", GLIDE: 6, "FX SEND": 34, "FX SEND 2": 26, "PATTERN GATE": 110 },
      patterns: {
        // verse: rising call, over Dm | Bb | C | Dm
        A: join(
          "D5! - - A4 - D5 - F5 - - - E5 - D5 - C5",
          "D5 - - - C5 - Bb4 - C5 - D5 - F5 - - -",
          "G5! - - F5 - E5 - C5 - - - E5 - G5 - -",
          "A5! - - - - - G5 F5 E5 - F5 - D5 - - -"),
        // chorus: higher, over Gm | Bb | C | A, the last bar climbing back to D
        B: join(
          "G5! - - - Bb5 - A5 - G5 - D5 - G5 - A5 -",
          "Bb5! - - - - - A5 Bb5 C6 - Bb5 - A5 - F5 -",
          "G5! - - - E5 - F5 - G5 - - - C6 - - -",
          "C#6! - - - - - - - E5 - A5 - C#6 - E6 -"),
        // bridge: long tones, then a run into the verse
        C: join(
          "F5 - - - - - - - D5 - - - - - - -",
          "E5 - - - - - - - G5 - - - - - - -",
          "A5 - - - - - - - - - - - - - - -",
          "A5 - - - - - - - D5 E5 F5 G5 A5 G5 F5 E5"),
        E: "D5! - - - - - - - - - - - - - - -",
        H: rest(16),
      },
    },
  ],
  // drums bass arps lead (a bank letter each), then repeats
  song: [
    "DAAH",       // intro: the drums build, bass and arps; no lead yet
    "AAAA x2",    // verse
    "BBBB x2",    // chorus
    "CCCC",       // bridge
    "AAAA",       // verse
    "BBBB x2",    // chorus
    "EEEE",       // ending: one bar, D minor
  ],
};
