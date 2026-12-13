# The engine's exports (`engine/melodee.wasm`)

Defined in `web/sim/sim.c` (in `engine/tessella-engine-source.zip`), these C exports drive both the browser `AudioWorklet` and Node.js headless tools:

| Export Function | Signature / Purpose |
|---|---|
| `_initialize()` | Initializes WASM runtime memory & static constructors. |
| `web_nor_erase()` | Clears simulated NOR flash storage (`0xFF`). |
| `web_boot()` | Boots the Tessella synthesizer engine and loads default demo state. |
| `web_render(n)` | Renders `n` stereo samples (`128` in AudioWorklet) and advances `web_ms()` UI/control timers. |
| `web_out_l()` / `web_out_r()` | Returns byte pointers in WASM linear memory to `Float32Array(n)` Left/Right audio buffers. |
| `web_stems_enable(on)` / `web_out_stem(tr)` | Enables sample-accurate 4-track pre-master stem capture (`mix.c` `track_capture`) and returns `Float32Array(n)` pointer for track `tr` (`0..3`). |
| `web_track_engine_name(tr)` | Returns null-terminated engine name string (`FM6`, `ORACLE`, `VA`, `MACRO`, `PRISM`, `TRIO`, `PHYS`, `DRUM`) for track `tr`. |
| `web_pair_state()` / `web_pair_get(p)` / `web_pair_set(p, m)` | Reads or sets Track Pairing mode (`0=OFF`, `1=DOUBLE`, `2=SPLIT`) for pair `0` (`T1+T2`) or `1` (`T3+T4`). |
| `web_buttons(mask)` | Sets 14-bit held button bitmask (`FX=1<<0`, `SCL=1<<1`, ..., `PLAY=1<<10`, `REC=1<<11`, `OCT-=1<<12`, `OCT+=1<<13`). |
| `web_keys(mask)` | Sets 27-bit held mini-keyboard bitmask. |
| `web_enc(role, delta)` | Turns encoder `role` (`0..6`) by signed integer detents `delta`. |
| `web_master(v)` | Sets master output level (`0..1023`). |
| `web_midi(status, d1, d2)` | Feeds MIDI channel messages (`0x80..0xEF`), Song Position (`0xF2`), and System Realtime Clock/Transport (`0xF8`/`0xFA`/`0xFB`/`0xFC`) into `midi_enqueue(..., 1)`. |
| `web_midi_out_enable(on)` / `web_midi_out_avail()` / `web_midi_out_pop()` | Enables Web MIDI OUT draining and pops 4-byte USB-MIDI packets (notes, CCs, Program Changes, 24 PPQN clock) from `midi_out_q[]`. |
| `web_midi_out_config(notes, clkOut)` / `web_midi_clock_in(ext)` / `web_midi_state()` | Configures `NOTES OUT` (`0=KEYS`, `1=ALL`, `2=OFF`), `CLOCK OUT`, external clock source (`INT`/`USB`), and reads live packed sync state + BPM. |
| `web_slot_buf()` / `web_slot_put(slot, len)` | Copies a `.tsp` project binary into WASM memory and loads it into slot `0..3` (`A..D`). Returns `0` on success. |
| `web_pid_*()` / `web_track_sound()` / `web_pattern_put()` / `web_song_put()` / `web_song_new()` / `web_play()` | Compose surface (used by `lib/tessella_compose.mjs`): every central parameter by id (name, range, value names, get / set), a track's engine + preset, whole pattern banks (64 steps), the SONG rows, a blank project, and play (the SONG if it has rows). |
| `web_song_get()` | Packs the song **as it is now** (unsaved edits included, no slot written, playback not stopped) into `web_slot_buf()` as one `.tsp` record; returns its length. Used by the Studio's **Share link** and the MCP `share_link` tool. |
| `web_lit_buttons()` / `web_lit_keys()` | Returns active LED bitmasks (plus `web_dim_*` and `web_breath_*` planes for UI glow animation). |
| `web_ink_name()` / `web_ink(n)` | Sets the internal OLED ink palette by name string. |

Pointers are byte offsets into `exports.memory.buffer`; strings come back through `web_txt_buf()`. [`lib/tessella_compose.mjs`](../lib/tessella_compose.mjs) and [`bin/compose_song.mjs`](../bin/compose_song.mjs) show them in use.
