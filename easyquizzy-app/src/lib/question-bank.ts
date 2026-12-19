// Reads the questions that are built into the app (questions-data.ts, encrypted) and opens them on the phone.
// Needs:  npm install @noble/ciphers   (plain JavaScript, no new APK build needed)
//
// Files next to this one (made by backend/pack_to_ts.py, do not edit by hand):
//   questions-data.ts   the encrypted questions
//   questions-key.ts    the key
import { gcm } from "@noble/ciphers/aes.js";
import { QUESTIONS_B64 } from "./questions-data";
import { QUESTIONS_KEY_HEX } from "./questions-key";

// One question of the pack. Short names keep the file small.
export type PackQuestion = {
  id: string;
  s: string;      // the question text
  o: string[];    // the options
  c: number;      // index of the CORRECT option in o
  en: string;     // explanation in English
  hi: string;     // explanation in Hindi
  d: number;      // difficulty
  lv: string;     // level code: PRE_A1, A1, A2, B1, B2, C1, C2
  sub: string;    // subject code
  ch?: string;    // topic (Grammar, Spelling ...), only when the pack has it
};

export type Pack = {
  version: number;
  generated_at: string | null;
  levels: { code: string; label: string }[];
  questions: PackQuestion[];
};

// ---- small helpers (written by hand so nothing depends on what the phone's JavaScript engine has) ----

function base64ToBytes(b64: string): Uint8Array {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Uint8Array(128);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)];
    const b = lookup[clean.charCodeAt(i + 1)];
    const c = lookup[clean.charCodeAt(i + 2)];
    const d = lookup[clean.charCodeAt(i + 3)];
    out[o++] = (a << 2) | (b >> 4);
    if (i + 2 < clean.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (i + 3 < clean.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

// UTF-8 bytes -> text (Hindi needs 3 bytes per letter)
function utf8ToString(bytes: Uint8Array): string {
  let s = "";
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    let cp: number;
    if (b < 0x80) cp = b;
    else if (b < 0xe0) cp = ((b & 0x1f) << 6) | (bytes[i++] & 0x3f);
    else if (b < 0xf0) cp = ((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    else {
      cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
    }
    if (cp > 0xffff) {
      cp -= 0x10000;
      s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      s += String.fromCharCode(cp);
    }
  }
  return s;
}

// ---- the pack ----

let cached: Pack | null = null;

// Decrypts once, then keeps the result in memory (the first call takes a moment, the next ones are instant).
export function loadPack(): Pack {
  if (cached) return cached;
  const blob = base64ToBytes(QUESTIONS_B64);
  const key = hexToBytes(QUESTIONS_KEY_HEX);
  const plain = gcm(key, blob.subarray(0, 12)).decrypt(blob.subarray(12)); // wrong key or damaged file = throws
  cached = JSON.parse(utf8ToString(plain)) as Pack;
  return cached;
}

// All questions of one level (null = every level).
export function getQuestions(level: string | null = null): PackQuestion[] {
  const all = loadPack().questions;
  return level ? all.filter((q) => q.lv === level) : all;
}

// n random questions of one level (null = every level), a fresh shuffle each time.
export function pickQuestions(level: string | null, n: number): PackQuestion[] {
  const list = getQuestions(level).slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, n);
}

// How many questions each level has, e.g. { A1: 112, B1: 100 }
export function countByLevel(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const q of loadPack().questions) out[q.lv] = (out[q.lv] ?? 0) + 1;
  return out;
}

// ---- NEW: find a pack question for a question that came from somewhere else ----
// The daily English quiz (English tab) comes from the server. Its questions are the same questions as the pack,
// so the Hindi explanation of the pack can be shown there too. The match is made on the question text AND its
// options (the same text with other options, for example "Which word is spelled correctly?", is a different question).
// If the options differ a little, the question text alone is used, but only when that text is in the pack once.
// Returns null when there is no match: the screen then simply shows the English explanation only.
function norm(t: string): string {
  return String(t ?? "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")     // curly single quotes
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')     // curly double quotes
    .replace(/[\u2013\u2014\u2212]/g, "-")           // dashes
    .replace(/\s+/g, " ")
    .trim();
}

let packIndex: { full: Map<string, PackQuestion>; stems: Map<string, PackQuestion[]> } | null = null;

function buildIndex() {
  const full = new Map<string, PackQuestion>();
  const stems = new Map<string, PackQuestion[]>();
  for (const q of loadPack().questions) {
    const stem = norm(q.s);
    const key = stem + "||" + q.o.map(norm).sort().join("|");
    if (!full.has(key)) full.set(key, q);
    const list = stems.get(stem) ?? [];
    list.push(q);
    stems.set(stem, list);
  }
  packIndex = { full, stems };
}

export function findPackQuestion(stem: string, options: string[] = []): PackQuestion | null {
  if (!packIndex) buildIndex();
  const idx = packIndex!;
  const s = norm(stem);
  const hit = idx.full.get(s + "||" + options.map(norm).sort().join("|"));
  if (hit) return hit;
  const same = idx.stems.get(s);
  return same && same.length === 1 ? same[0] : null;
}