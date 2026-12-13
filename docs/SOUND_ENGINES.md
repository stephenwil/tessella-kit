# Tessella's sound engines

*Technical detail, from the engine source (`firmware/src/eng_*.c`, `engines.c`, `voice.c`, `mix.c`). Infographic:
[`sound_engines_infographic.html`](sound_engines_infographic.html) ([PNG](sound_engines_infographic.png)).*

A **sound engine** is the part of Tessella that turns a note into audio. Each of the four tracks picks one engine
and one of its presets. The sequencer and generators decide *which* notes play and *when*; the engine decides
*what they sound like*.

## 1. The eight engines at a glance

| Engine | Kind of synthesis | Sounds like | Presets | Voices per track | Its 8 EDIT controls | Comes from |
| --- | --- | --- | --- | --- | --- | --- |
| **FM6** | 6-operator FM (frequency modulation), DX7-compatible | electric pianos, bells, brass, basses, plucks, glassy pads | 40 | 16 | ALG FB MLVL MRAT MEG VMOD DTUN AEG | Dexed / MSFA restated in C; patches by Felucca and Melodee |
| **ORACLE** | subtractive analog: 2 oscillators, Poly-Mod, 4-pole ladder | fat polysynth leads, brass, pads, sync sweeps | 24 | up to 8 (5 on one core) | CUT RES TUNE A TUNE B PW A PW B LVL A LVL B | after the Prophet-5; Melodee's Prophet engine, back under its own name |
| **VA** | subtractive virtual analog: 2 osc + sub, FM/Ring/Sync, 12/24 dB LP/BP/HP, 3 EGs, 2 LFOs | supersaw leads, acid & sub basses, brass, plucks, sync & FM sweeps, warm pads | 16 | 8 | WAVE TUNE DETN SUB TYPE CUT RES FENV | Tessella's own design, inspired by the Synth1 / Nord Lead / fm1-sy1 lineage |
| **MACRO** | 24-model macro oscillator (Mutable Instruments Plaits, full Orange/Green/Red banks) | 6-op FM, wave terrain, string machine, chiptune, VA/VCF, waveshaper, formant, wavetable, chords, choir/speech, swarm, particle, pluck, modal bell, analog drums | 24 | 8 | MODEL HARM TIMBR MORPH DECAY COLOR HIT AUX | Mutable Instruments Plaits by Emilie Gillet (MIT), wrapped in an 8-voice polyphonic C++ pool |
| **PRISM** | true-stereo 7-voice unison morphing wavetable (8 mipmapped banks, 24 dB stereo SVF, sub, drift) | widescreen cinema pads, glass keys/plucks, velvet choirs, organ beds, liquid acid basses, chrome bells, cyber textures | 20 | 8 | TABLE POS UNIS SUB CUT RES FENV DRIFT | Tessella's own browser-power true-stereo wavetable engine (`eng_prism.c`) |
| **TRIO** | 3-oscillator 8-bit chip synth, ring mod, hard sync, multimode filter | chiptune leads, arps, buzzy basses, chip choirs | 16 | 8 | WAVE INT2 INT3 DTN MODE CUT RES PW | Melodee's own design, in the style of early home-computer sound chips |
| **PHYS** | physical modelling: modal bodies, strings, drum heads, sympathetic strings | marimba, bells, plucked strings, sitar, hand drums | 17 | 3 | MODEL STRC BRIT DAMP POS ACC BOW EXC | DaisySP (Electrosmith, Emilie Gillet) and Mutable Rings, ported to fixed point |
| **DRUM** | circuit-modelled drum machine, 8 lanes | TR-808 and TR-909 style kits | 2 (808 KIT, 909 KIT) | 8 lanes | KIT TUNE TONE DECY SNAP ACC KICK DRV | 808 circuits after Werner et al. (DAFx-14, ICMC-SMC 2014); 909 from 9W9 |

`node bin/compose_song.mjs --sounds` lists every preset; `--params` every parameter.

## 2. Where an engine sits in the signal path

```
 sequencer / generators / MIDI / keys
        │  note, velocity, gate, accent, slide
        ▼
 voice allocation (voice.c) ── POLY / MONO / LEGATO / UNISON, glide, shared voice budget
        │  per voice: ADSR, LFO, pitch (vmod_t)
        ▼
 ENGINE  note_on() once per note, render() fills the voice's samples      ◄── this document
        │  sum of the track's voices (mono or true stereo for PRISM)
        ▼
 track (mix.c): optional stereo insert → LEVEL, PAN, spread → FX SEND 1/2/3
        │                                                     │
        ▼                                                     ▼
 master mix  ◄────────────── FX RETURN ◄──── send effects 1..3 (OFF PHASER WIDTH FORMANT TAPE
        │                                                     SPIT ECHO ROOM REVERB CHORUS FILTER
        │                                                     HALL SHIMMER DELAY)
        ▼
 DC filter, limiter, soft clip → 44.1 kHz stereo out (AudioWorklet in the browser)
```

- **Audio rate vs control rate.** Engines render audio at 44.1 kHz; modulation (envelopes, LFOs, the mod matrix)
  is computed once per control tick of 32 samples (~0.73 ms). FM6 runs Dexed's 64-sample blocks: two ticks.
- **The voice budget.** All four tracks share one budget (normally 16 units; more when the device's second core
  is online). An FM6 voice costs 1 unit, an ordinary engine's voice 2, a single-core ORACLE voice 3. When it is
  full, a new note takes the oldest released voice anywhere, then the oldest extra UNISON voice, then the oldest
  held voice that is not a POLY part's lowest note; a stolen voice fades out over one block to avoid a click.
- **Shared controls.** Every track has the same outer layer, whichever engine it uses: an ADSR envelope, an LFO,
  voice mode and glide, and *ENV / LFO → FILTER* and *→ SHAPE* routings. Each engine decides what "filter" and
  "shape" mean for it (table in section 4). FM6 and ORACLE use their **own** envelopes for loudness
  (`ownenv`), so the track ADSR does nothing on them.

## 3. Each engine in detail

### FM6: six-operator FM

**Idea.** An *operator* is a sine oscillator with its own envelope. In FM, one operator (a *modulator*) wobbles the
pitch of another (a *carrier*) so fast that you hear new overtones instead of vibrato. More modulator level =
brighter, more metallic. Six operators wired in one of **32 algorithms** (the wiring diagrams of the Yamaha DX7)
give everything from soft pianos to clangorous bells.

- **The patch is the sound.** Each track holds a full DX7 single voice (155 bytes): six operators, each with a
  4-rate / 4-level envelope, keyboard level and rate scaling, velocity sensitivity, ratio or fixed frequency,
  detune; plus algorithm, feedback, LFO, pitch envelope and transpose. The Sound Editor edits it operator by
  operator and imports DX7 `.syx` banks; DX7 SysEx works over USB-MIDI.
- **Rendering.** Dexed's synthesis (Pascal Gauthier, on Google's MSFA by Raph Levien) restated in C with fp32
  signals. An ENGINE setting picks **MODERN** (MSFA), **MARK I** (the DX7's own log-sine / exponent tables and
  feedback loops) or **OPL** resolution. Voices are allocated and handed over the way Dexed does (16 per track).
- **The EDIT macros** sit on top of the patch and are neutral at 0, so the patch plays untouched:

  | Macro | What it does |
  | --- | --- |
  | ALG | 0 = the patch's algorithm, 1..32 = another |
  | FB | adds to the feedback (operator modulating itself: a sine turns towards a saw / noise) |
  | MLVL | output level of every modulator, ±36 dB: **the brightness knob** |
  | MRAT | adds to the modulators' coarse ratio: changes which overtones appear |
  | MEG | modulator envelope times: + slower (tone evolves), − faster (snappier) |
  | VMOD | modulator velocity sensitivity: harder hits sound brighter |
  | DTUN | spreads the carriers in pitch (up to ±36 cents): chorus-like width |
  | AEG | carrier (= loudness) envelope times: + slower attack and release, − faster |

- **Track routings.** FLT moves MLVL, SHP the feedback, PIT the pitch.

### ORACLE: two oscillators, Poly-Mod and a ladder filter

**Idea.** Classic *subtractive* synthesis: start with harmonically rich waves, then carve them with a resonant
low-pass filter whose cutoff moves with an envelope.

- **Signal path.** Oscillator A (saw, pulse; can hard-sync to B) and oscillator B (saw, triangle, pulse; keyed or
  fixed, with a low-frequency range) plus noise → mixer → **4-pole ladder filter** (LATE: the later model with
  linear stages; EARLY: each stage saturating, with a linear filter-envelope decay) → amp.
- **Poly-Mod.** The filter envelope and oscillator B can modulate A's pitch, A's pulse width and the cutoff: the
  source of the instrument's growls, bells and sweeps. The LFO (with noise mixed in) routes to both pitches, both
  widths and the cutoff.
- **VINTAGE** gives each voice its own small error in tuning, cutoff, level and envelope times, the way an old
  analog unit drifts.
- The patch is 52 values (the panel's, in the original order); the 8 **MACRO** controls offset it: CUT, RES,
  TUNE A, TUNE B, PW A, PW B, LVL A, LVL B. Cords, motion recording and the HOME knobs move these.

### VA: virtual analog (two oscillators + sub, FM / Ring / Sync, 12 & 24 dB filter)

**Idea.** A punchy, versatile virtual-analog subtractive synth in the Synth1 / Nord Lead / fm1-sy1 lineage, written
as Tessella's own fixed-point engine (`firmware/src/eng_va.c`) so the 13 generators can drive classic supersaw leads,
sub & acid basses, sync sweeps, glassy ring-mod bells, and warm pads.

- **Oscillators.** Two polyBLEP-antialiased main oscillators plus a **−1 octave sub oscillator** (`SUB`):
  - **WAVE** selects 8 dual-oscillator pairings and cross-modulation topologies: `SAW`, `PULSE`, `SW+PL`, `SUPER`
    (thick detuned supersaw), `TRI`, `FM`, `RING`, and `SYNC` (hard sync of Osc 2 to Osc 1).
  - **TUNE** offsets Osc 2 by −24..+24 semitones; **DETN** spreads Osc 1/2 in cents (and modulates supersaw/PWM/FM
    depth); **SUB** mixes the −1 octave sub oscillator.
- **Filter.** **TYPE** picks between six state-variable modes: `LP24` (cascaded 24 dB/oct ladder-like steep roll-off),
  `LP12`, `BP12`, `BP24`, `HP12`, and `HP24`, with saturating resonance (`CUT`, `RES`) and bipolar filter envelope
  depth (`FENV`, −64..+63).
- **Three envelopes & two LFOs.** Uses the track ADSR for loudness (`EG 1`), a dedicated filter envelope (`EG 2` driven
  by `FENV`), and a fast pitch / sync-sweep modulation envelope (`EG 3` on sync and punchy bass presets), plus the
  track LFO (`LFO 1`) and a per-voice PWM / analog-drift LFO (`LFO 2`).
- **16 factory presets** cover leads, pads, basses, brass, plucks, sync sweeps, FM/ring bells, and classic VA keys.

### MACRO: 24-model polyphonic macro oscillator (Plaits)

**Idea.** An 8-voice polyphonic macro oscillator (`firmware/src/eng_macro.c`, `firmware/src/macro_glue.cc`) built on
Emilie Gillet's **Mutable Instruments Plaits** (`firmware/third_party/mi`, MIT), exposing **all 24 Plaits v1.2 models**
with up to 8 simultaneous voices per track (at 1 voice-budget unit per voice, so an 8-note MACRO chord plays
cleanly alongside other tracks within the standard 16-unit budget).

- **All 24 models** (`MODEL`, `0..23`):
  - **Orange bank (0–7):** `VCF` (classic VA with resonant VCF), `PHASE` (phase distortion), `FM 1` / `FM 2` / `FM 3`
    (three 32-patch 6-operator DX7-style FM banks), `TERRN` (2D wave terrain), `STRNG` (string machine ensemble),
    `CHIP` (chiptune arpeggio/chord).
  - **Green bank (8–15):** `VA` (detuned dual VA), `WSHP` (waveshaper / wavefolder), `2OP` (2-operator FM), `GRAIN`
    (grainlet formant), `HARM` (harmonic additive), `WTBL` (4-bank wavetable), `CHORD` (polyphonic chord generator),
    `VOX` (vowel & speech synthesis).
  - **Red bank (16–23):** `SWARM` (8-oscillator saw swarm), `NOISE` (clocked filtered noise), `PART` (resonant
    particle cloud), `PLUCK` (inharmonic plucked string), `BELL` (modal resonator), `KICK` (analog bass drum), `SNARE`
    (analog snare), `HAT` (metallic hi-hat).
- **EDIT pages:** `MACRO` (`MODEL`, `HARM`, `TIMBR`, `MORPH`) and `GATE` (`DECAY`, `COLOR` for LPG response, `HIT` =
  `OFF` lets the track ADSR shape sustained notes, `ON` triggers Plaits' internal low-pass gate / struck & 6-op FM
  envelopes, and `AUX` blends Plaits' secondary output).
- **24 factory presets** give every single Plaits model its own polyphonic starting point (`INIT MACRO` through
  `METAL HAT`).

### PRISM: stereo unison morphing wavetable synthesizer

**Idea.** A modern browser-class polyphonic stereo wavetable synth (`firmware/src/eng_prism.c`, built into the
web/studio WASM build via `MELODEE_PRISM=1`) with **8 curated 8-frame band-limited wavetable banks**, up to **7
true-stereo unison oscillators per voice**, a **−1 octave sub oscillator**, a **true-stereo 24 dB/oct saturating ZDF
Cytomic SVF**, and **8-voice polyphony** at 1 voice-budget unit per voice.

- **Wavetable banks (`BANK`, `0..7`):** `WARM` (analog saw/pulse/supershape morphs), `GLASS` (crystalline FM & bell
  spectra), `CHOIR` (vocal formants *Ah / Eh / Ee / Oh / Oo*), `ORGAN` (additive drawbars & church reeds), `METAL`
  (inharmonic ring & metallic bells), `ACID` (resonant squelch & folded harmonics), `REED` (woodwind & brass
  overtones), and `CYBER` (digital formant/bit-wave sweeps). Each frame is precomputed into 4 octave-band-limited
  mipmaps (`256` samples/cycle) so high notes stay clean without aliasing.
- **Continuous morph & true-stereo unison:** `MORPH` smoothly crossfades across all 8 frames of the selected bank
  (and is modulated by `ENV/LFO → SHAPE`). `UNIS` dials from a single centered oscillator (`0`) up to **7 detuned
  oscillators spread across the stereo field** with equal-power panning — producing true left/right width on a single
  held note even with track `SPRD = 0`. `SUB` mixes a phase-locked centered `−1 octave` sine/triangle sub-oscillator.
- **Stereo filter & organic drift:** `CUT`, `RES`, and bipolar `FENV` (`−64..+63`) drive a dual-channel cascaded
  24 dB/oct saturating zero-delay-feedback Cytomic state-variable filter (`LP24`). `DRIFT` adds gentle per-voice
  analog pitch and stereo-detune wander.
- **20 factory presets** span lush stereo pads (`AURORA PAD`, `CATHEDRAL`, `VELVET CHOIR`, `DEEP HORIZON`), crystal
  keys & plucks (`GLASS PLUCK`, `BELL PRISM`, `STAR CHIME`), modern basses (`SUB MONOLITH`, `ACID PRISM`), and
  cinematic leads (`HYPER LEAD`, `CYBER DRIFT`, `NEON BRASS`).

### TRIO: an 8-bit chip voice

**Idea.** Three simple oscillators of the kind in early home-computer sound chips, made to interact.

- **Waves:** triangle, saw, pulse (with width), pitched noise, and two *combined* waves (saw AND triangle, pulse
  AND saw: the bitwise AND of the two, as those chips mixed waveforms). **WAVE** picks one of 16 sets of three
  waves, levels and interactions.
- **RING:** oscillator 1 flips sign with oscillator 3's top phase bit (an XOR ring modulator: metallic tones).
  **SYNC:** oscillator 2 restarts every cycle of oscillator 1 (the tearing "sync lead").
- **INT2 / INT3** set oscillators 2 and 3 as intervals in semitones; **DTN** detunes them apart in cents.
- **Filter:** a 12 dB/oct state-variable filter with LP / BP / HP / notch (MODE, CUT, RES), a saturating input,
  a compressed band-pass state (loud resonance gets gritty rather than ringing) and slow random cutoff drift.
- **Clean edges.** Every saw/pulse step, sync restart and ring flip gets a polyBLEP correction, so high notes don't
  alias; the combined waves alias on purpose, like the originals.

### PHYS: physical models

**Idea.** Instead of oscillators, simulate an object being struck, plucked or bowed and let it ring.

| MODEL | The object | What the controls mean |
| --- | --- | --- |
| **MODAL** | a bank of 12 resonant modes: bells, bars, plates | STRC stretches the partials (harmonic → inharmonic), BRIT keeps high modes ringing, DAMP the decay, POS the strike position |
| **STRNG** | an extended Karplus-Strong string plucked by a noise burst | STRC: buzzy curved bridge (sitar-like) ↔ stiff (piano-like); BRIT the pluck tone; POS the pluck position |
| **MEMB** | a struck drum head (modes of a circular membrane) | HARM ideal head (toms, timpani) ↔ loaded head (tabla-like); POS centre → rim; BEND drops the pitch after the hit |
| **SYMP** | the plucked string plus three sympathetic strings | CHRD tunes them (OCT 5TH 4TH MAJ MIN SUS 7TH, or the scale root); SYMP how much they take; BUZZ the bridge |

ACC is the accent at full velocity (brighter, longer, louder strike); **BOW** > 0 sustains the object with random
excitation (bowed or blown) instead of a single hit; **EXC** mixes the mallet or pick itself into the output.
Physical models are the most expensive per voice, so PHYS plays 3 voices per track.

### DRUM: the drum machine

**Idea.** A drum kit where each drum is a model of an analog circuit, not a recording.

- **Eight lanes**, one per drum role: kick, snare, clap, closed hat, open hat, tom, rim, bell (`K S CP CH OH T RIM
  BELL` in step notation). Each lane is mono: a new hit retriggers it; **a closed hat chokes the open hat**.
- **808 KIT:** models of the TR-808's voice circuits (after K. J. Werner et al.'s physically-informed bass drum
  and cymbal models, and the service notes' frequencies and decay times), with the 808's General MIDI map (three
  toms, three congas, maracas, claves, cowbell, cymbal).
- **909 KIT:** the TR-909 voices of 9W9, ported line for line.
- Controls: KIT, TUNE, TONE, DECY (decay), SNAP, ACC (accent), KICK (PUNCH / ROUND), DRV (drive). A per-voice drum
  patch adds tune, decay and character offsets for each of 16 drum sounds.
- Hits are one-shots: key release does not end them, and a DRUM track is always POLY with no glide.

## 4. The same knob, eight meanings

| Track control | FM6 | ORACLE | VA | MACRO | PRISM | TRIO | PHYS | DRUM |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ENV / LFO → **FILTER** | modulator level (MLVL) | cutoff | CUT | TIMBR | CUT | CUT | BRIT | — |
| ENV / LFO → **SHAPE** | feedback | both pulse widths | PWM / FM / Sync depth | MORPH | MORPH | pulse width | — | — |
| Loudness envelope | its own (operator EGs) | its own (amp EG) | track ADSR | track ADSR (plus LPG when HIT ON) | track ADSR | track ADSR | track ADSR (on top of the ring-out) | the hit's own decay |
| HOME knobs 1-4 | MLVL MRAT MEG DTUN | CUT RES TUNE B LVL B | CUT RES FENV DETN | HARM TIMBR MORPH MODEL | MORPH UNIS CUT RES | CUT RES PW INT2 | STRC BRIT DAMP POS | TUNE TONE DECY SNAP |

## 5. Inside: the engine contract (`engine_t`, `core.h`)

Every engine is one C file that fills in a table of facts and functions. The rest of Tessella (sequencer, voice
allocation, effects, the panel, presets, projects, the Sound Editor protocol) only ever talks to that table.

| Field | Required | Purpose |
| --- | --- | --- |
| `name`, `page_title[2]` | yes | shown in PRESETS and the editor; the titles of the two EDIT pages |
| `edit[8]` | yes | the 8 EDIT controls `P_E0..P_E7`: label, format, range, default |
| `presets`, `npresets` | yes | the factory sounds (or `preset_make` to build them on demand) |
| `note_on(track, voice)` | yes | a voice starts a note: reset phases, strike the model, start envelopes |
| `render(track, voice, out, n, mod)` | yes | add `n` samples of this voice to `out`; `mod` holds this tick's pitch, filter, shape, amp |
| `knob[4]` | yes | which parameters the four HOME knobs move |
| `poly` / `cap` / `units` | optional | voice cap, and its cost in the shared voice budget |
| `stereo` | optional | engine writes Left into `spread_buf` and Right into `out` for zero-crosstalk true-stereo rendering |
| `ownenv` + `done` | optional | the engine's own envelopes are the loudness; `done` says when a voice has finished |
| `block`, `post` | optional | once per block before / after the track's voices (shared state, DC filter) |
| `alloc`, `legato`, `mono_key` | optional | custom voice choice and mono hand-over (FM6 does it Dexed's way) |
| `amp`, `keys`, `desc`, `keep`, `oneshot`, `sampled` | optional | amplitude curve, key map, mode-dependent labels, state kept on retrigger, drum-style hits, sample playback |

Per-track working memory beyond the voice comes from a shared arena (`eng_state_size` in `engines.c`) and is
released when the track switches engine, so only the engines in use cost RAM.

## 6. Adding your own engine

1. **Write `firmware/src/eng_mine.c`**: your `note_on` and `render`, a preset table and a `static const engine_t
   ENG_MINE = { ... }`. Keep the DSP in fixed point or plain float without 64-bit division (the device's libgcc
   has none); anything placed in `.audio_text` needs `aligned(16)`.
2. **`#include` it in `engines.c`** next to the others.
3. **Give it a new index at the end of `ENGINES[]`** (24 today) and raise `NENGINES` in `core.h`. Never reorder or
   reuse an index: projects, user presets and the Sound Editor protocol store engine numbers. Retired engines
   keep their slot as `ENG_RETIRED` for this reason.
4. **Show it:** add the index to `ENGINE_ORDER` (the browsing order) and update `NENG_SHOWN` / `ENG_BUILT` in
   `core.h` (and a build flag if it is optional).
5. **State:** if a track needs more than the voice struct, add a case to `eng_state_size`.
6. **Words and help:** every new label must be speakable by the screen reader (`firmware/words.tsv` in `engine/tessella-engine-source.zip`); give parameters help text.
7. **Test and measure:** the CPU budget, then rebuild the web engine
   (`web/sim/build.sh` in `engine/tessella-engine-source.zip`). In the browser it appears in the Studio, the Sound Editor, `--sounds` and the MCP tools
   automatically.
8. **Licence:** the engine is GPL-3.0-only, so a published build of it must ship its source (the publish script
   does this for the showcase and the kit).

## 7. Engine numbers (stored in projects; append-only)

| Index | Engine | | Index | Engine |
| --- | --- | --- | --- | --- |
| 0-4 | retired (ANALOG, DIGITAL, PHASE, SID, SAMPLE) | | 12 | **FM6** |
| 5 | VOICE (formant; legacy builds only) | | 13 | SLICE (optional build) |
| 6 | **TRIO** | | 14-18 | retired / reserved (OBXF, CZ-1, 16-18) |
| 7 | WHEEL (legacy builds only) | | 19 | **ORACLE** |
| 8 | retired (GRAIN) | | 20 | reserved (Prophet user bank) |
| 9 | **PHYS** | | 21 | **MACRO** (Plaits, web/studio build) |
| 10 | **DRUM** | | 22 | **VA** |
| 11 | NOISE (legacy builds only) | | 23 | **PRISM** (wavetable unison, web/studio build) |
| | | | 24+ | yours |

A project naming a retired engine loads FM6 in its place (`ENGI_FALLBACK`).
