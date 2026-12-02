// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Stephen Wilson (Tessella)
// Tessella share links: a whole song (one TSP1 record, as a .tsp file holds it) carried in the URL itself, so a link
// plays the song with no server and no upload. The record is deflated (CompressionStream "deflate-raw") and written
// base64url after "#song=": ~24 KB becomes ~1.4 KB of link. The fragment never reaches a server, so no length limit
// on the way in. Used by the Studio, sim/index.html (Share link, opening a link), the Showcase (paste a link, share the playing tune).

export const SONG_KEY = "song";
const MAX_SONG = 256 * 1024;                   // refuse anything bigger once inflated (a real record is ~24 KB)

const b64url = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64url = (str) => {
  const s = atob(str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { reader.cancel(); throw new Error("shared song is too large"); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** true for the start of a TSP1 record ("TSP1" little-endian) */
export const isTsp = (b) => b && b.length >= 16 && b[0] === 0x54 && b[1] === 0x53 && b[2] === 0x50 && b[3] === 0x31;

/** the song's name (TSP1 part 10), "" if it has none, null if this is not a TSP1 record */
export function tspName(b) {
  if (!isTsp(b)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  let at = 12;
  for (let k = v.getUint16(8, true); k > 0 && at + 4 <= b.length; k--) {
    const len = v.getUint16(at + 2, true);
    if (b[at] === 10) {
      const n = b.subarray(at + 4, Math.min(b.length, at + 4 + len)), z = n.indexOf(0);
      return String.fromCharCode(...(z < 0 ? n : n.subarray(0, z))).trim();
    }
    at += 4 + len;
  }
  return "";
}

/** TSP1 record -> the text after "#song=" */
export async function encodeSong(bytes) {
  if (!isTsp(bytes)) throw new Error("not a Tessella song (.tsp)");
  return b64url(await pipe(bytes, new CompressionStream("deflate-raw")));
}

/** the text after "#song=" -> TSP1 record (throws on anything else) */
export async function decodeSong(text) {
  const bytes = await pipe(unb64url(text.trim()), new DecompressionStream("deflate-raw"), MAX_SONG);
  if (!isTsp(bytes)) throw new Error("the link does not hold a Tessella song");
  return bytes;
}

/** TSP1 record -> a full share link to the Studio (studioUrl: the Studio page's URL, default the one next to this module) */
export async function songLink(bytes, studioUrl = new URL("./", import.meta.url).href) {
  const u = new URL(studioUrl);
  u.search = "";
  u.hash = `${SONG_KEY}=${await encodeSong(bytes)}`;
  return u.href;
}

/** the encoded song in a URL or pasted link ("...#song=..."), or null */
export function songParam(urlOrText) {
  const m = /[#&]song=([A-Za-z0-9_-]+)/.exec(String(urlOrText || ""));
  return m ? m[1] : null;
}
