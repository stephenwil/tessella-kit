# Tessella MCP server

`mcp/tessella_mcp_server.mjs` is a **Model Context Protocol** (2024-11-05) server on stdio, with no dependencies. It runs
the Tessella sound engine (`engine/melodee.wasm`) inside Node.js, so an AI agent (Claude, Cursor, any MCP client)
can write songs, load and play `.tsp` tunes, change sounds and parameters, and render WAV files or four-track stems.

## Add it to your MCP client

```json
{
  "mcpServers": {
    "tessella": {
      "command": "node",
      "args": ["/ABS/PATH/TO/tessella-kit/mcp/tessella_mcp_server.mjs"]
    }
  }
}
```

Claude Code: `claude mcp add tessella -- node /ABS/PATH/TO/tessella-kit/mcp/tessella_mcp_server.mjs`.

Check it works:

```bash
node mcp/tessella_mcp_server.mjs --self-test
```

That loads `still-tide`, renders a 1.5 s WAV and a stems ZIP, saves a `.tsp`, and fails if any of them is empty or
silent. Requests run one at a time in the order they arrive (there is one engine), so each call sees the result of
the one before.

## Tools (18)

| Tool | Purpose |
| --- | --- |
| `list_tunes` | List all curated `.tsp` tune carts from `tunes/tunes.json` with genre, BPM, scale, engines, generators, and byte size. |
| `load_tune` | Load a `.tsp` tune by catalog ID (e.g. `still-tide`) or file path into Slot A–D (`0..3`) and optionally start playback. |
| `save_tune` | Export any loaded slot (`0..3`) to a portable `.tsp` file on disk. |
| `compose_song` | **Write a whole song** from a SONG SPEC ([SONG_SPEC.md](SONG_SPEC.md)): name, tempo, globals, up to 4 tracks (sound `ENGINE/PRESET`, `root`/`scale`/`quantize`, `generator` mode & settings like `{ mode: "TURING", length: 16, prob: 25 }`, parameters by name, pattern banks A–H in step notation) and SONG rows. Starts a new project, returns a share link; then `render_wav`, `render_stems_zip`, `save_tune` work on it. |
| `describe_song` | **Read a song back into an editable SONG SPEC**: omit `tune`, `slot`, and `share_link` for the live playing song (unsaved edits included), or pass a catalog `tune` ID / `.tsp` path, `slot` (`0..3`), or `share_link` (`#song=...`) without disturbing playback. Edit the returned spec and pass it back to `compose_song`. |
| `list_sounds` | Every engine and its presets, as `ENGINE/PRESET` names for `compose_song`. |
| `find_params` | Search the central parameters by name: track or global, range, default, value names. |
| `set_params` | Set parameters by name on a track, e.g. `{ "VOICE MODE": "MONO", "GLIDE": 10 }`. |
| `share_link` | A link that plays the song in any browser: the whole song packed into the URL (`#song=…`, ~1.5 KB). No slot: the live song, unsaved changes included; or a slot `0..3`. Optional `studio_url` (default the public Studio, `https://stephenwil.github.io/tessella-showcase/sim/`). |
| `inspect_state` | Read live playing state, BPM, clock source (`INTERNAL`/`EXTERNAL`), MIDI OUT config, loaded slots, and all 4 tracks' active sound engine & generator mode. |
| `transport` | `play`, `stop`, or `restart_slot_a`, plus optional `master_volume` (`0..1023`). |
| `panel_action` | Press virtual panel buttons (`FX`..`OCT+`), turn encoders (`SELECT`, `ALGO`, `PRESETS`, `K1`..`K4`), or trigger virtual keys (`0..26`). |
| `send_midi` | Send MIDI `note_on`, `note_off`, `cc`, `program_change`, or realtime clock/transport (`clock`, `start`, `continue`, `stop`) and optionally capture emitted MIDI OUT packets. |
| `set_midi_sync` | Configure External MIDI Clock IN, MIDI OUT enable, Notes mode (`ALL`/`KEYS`/`OFF`), and `24 PPQN` Clock Out. |
| `render_wav` | Offline-render 16-bit / 44.1 kHz Stereo PCM WAV (with optional timed MIDI schedule) and return Peak dBFS, RMS dBFS, ZCR, Spectral Centroid, and clipping check. |
| `render_stems_zip` | Offline-render **Master Stereo WAV + all 4 isolated pre-master tracks (`T1`–`T4`)** into a single lossless CRC-32 `.zip` archive with per-track Peak & RMS dBFS metrics. |
| `render_thumbnail` | Render deterministic SVG cover art (and optional 720×224 wide banner) drawn directly from a song's own music on a scratch engine without disturbing live playback. Accepts `tune`, `slot`, `share_link`, or defaults to the live song. |
| `publish_tune` | Validate a tune on `melodee.wasm`, verify non-silent audio, render its cover + wide banner SVGs, generate a `tessella.tunes.v1` catalog entry (default `CC BY 4.0`), write a ready-to-submit bundle (`.tsp`, cover, banner, `tunes_entry.json`, `SUBMISSION.md`), and return a pre-filled `tessella-showcase` submission issue URL. |

## Resources (2)

- `tessella://tunes` — JSON catalog of all curated `.tsp` tune carts.
- `tessella://state` — Live WebAssembly engine state snapshot.

## Writing, remixing & publishing songs

`compose_song` takes a SONG SPEC: see [SONG_SPEC.md](SONG_SPEC.md), and the song files in [`songs/`](../songs/).
A good request names a mood, a key or tempo and a length; the agent can call `list_sounds` and `find_params` to
choose sounds, mix `STEP` patterns with generative tracks (`TURING`, `MARKOV`, `EUCLID`, `ATLAS`, `CHORD`, …),
`render_wav` to check the levels, `render_thumbnail` to generate its cover art, and `share_link` to give you a link
that plays the result.

To remix an existing tune (or refine the live song), call `describe_song` to get its editable SONG SPEC, tweak any
track, generator setting, pattern or tempo, and send it back to `compose_song`. When a tune is ready for the public
jukebox, call `publish_tune` to build the submission bundle (under **CC BY 4.0**) and get a pre-filled link to submit
it to `tessella-showcase`.
