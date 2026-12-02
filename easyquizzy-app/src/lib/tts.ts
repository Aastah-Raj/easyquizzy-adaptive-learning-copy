/**
 * tts.ts - on-device text-to-speech for reading a question/answer aloud (expo-speech only; no neural
 * voices or voice downloads - this is a quiz app, not a voice companion, so the OS's own TTS engine is
 * enough and works fully offline).
 *
 * Long-text handling: expo-speech's Speech.speak() does not truncate gracefully past the platform's real
 * limit (Speech.maxSpeechInputLength) - it errors out with no audio at all for that call instead. A long
 * question + all of its options can exceed that, so text is split into sentence-bounded chunks under the
 * limit and spoken as a sequential queue.
 */
import * as ExpoSpeech from 'expo-speech';

// Matches all standard emoji Unicode blocks plus markdown bullets/markers so TTS never reads them aloud.
const EMOJI_RE = /[☀-➿\u{1F300}-\u{1FAFF}\u{2702}-\u{27B0}️‍⃣❤♥♦♣♠]/gu;
const DEVANAGARI_RE = /[ऀ-ॿ]/;

function clean(text: string): string {
  return text
    .replace(EMOJI_RE, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/#{1,6}\s/g, '')
    .replace(/\n+/g, '. ')
    .replace(/\.{2,}/g, '.')
    .replace(/  +/g, ' ')
    .trim();
}

function chunkForSpeech(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [text];
  const chunks: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if ((current + sentence).length > maxLen && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
    while (current.length > maxLen) {
      chunks.push(current.slice(0, maxLen).trim());
      current = current.slice(maxLen);
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

let _speechToken = 0;

/** Speaks `text` aloud. Cancels any speech already in progress first (never overlaps). */
export async function speak(text: string): Promise<void> {
  const cleaned = clean(text);
  if (!cleaned) return;
  const myToken = ++_speechToken;
  ExpoSpeech.stop();

  const language = DEVANAGARI_RE.test(cleaned) ? 'hi-IN' : 'en-IN';
  const maxLen = ExpoSpeech.maxSpeechInputLength > 0 ? ExpoSpeech.maxSpeechInputLength : 3500;
  const chunks = chunkForSpeech(cleaned, maxLen);

  for (const chunk of chunks) {
    if (myToken !== _speechToken) return; // superseded by a newer speak()/stop() call
    await new Promise<void>(resolve => {
      ExpoSpeech.speak(chunk, {
        language,
        pitch: 1.0,
        rate: 0.95,
        onDone: resolve,
        onStopped: resolve,
        onError: () => resolve(),
      });
    });
  }
}

export function stop(): void {
  _speechToken++;
  try { ExpoSpeech.stop(); } catch {}
}

export async function isSpeaking(): Promise<boolean> {
  return ExpoSpeech.isSpeakingAsync();
}
