// Checks that the pack in src/lib opens with the key. Run from the easyquizzy-app folder:
//     node check_pack.mjs
import { gcm } from "@noble/ciphers/aes.js";
import fs from "fs";

const read = (f) => fs.readFileSync(`src/lib/${f}`, "utf8");
const b64 = read("questions-data.ts").match(/"([^"]+)"/)[1];
const keyHex = read("questions-key.ts").match(/"([0-9a-f]+)"/)[1];

const blob = Uint8Array.from(Buffer.from(b64, "base64"));
const key = Uint8Array.from(Buffer.from(keyHex, "hex"));
const plain = gcm(key, blob.subarray(0, 12)).decrypt(blob.subarray(12));
const pack = JSON.parse(new TextDecoder().decode(plain));

const by = {};
for (const q of pack.questions) by[q.lv] = (by[q.lv] ?? 0) + 1;
const q = pack.questions[0];
console.log("OK. Questions:", pack.questions.length);
console.log("By level:", by);
console.log("First question:", q.s);
console.log("Options:", q.o, "| correct index:", q.c);
console.log("English:", q.en);
console.log("Hindi:  ", q.hi);