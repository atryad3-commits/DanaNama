/**
 * Cryptographically strong unbiased random integer in [0, maxExclusive).
 * Falls back to Math.random() only in environments without Web Crypto.
 */
export function cryptoRandomInt(maxExclusive: number): number {
  if (!Number.isFinite(maxExclusive) || maxExclusive <= 1) {
    return 0;
  }
  const bound = Math.floor(maxExclusive);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const uint32Max = 0x100000000;
    const limit = Math.floor(uint32Max / bound) * bound;
    const buf = new Uint32Array(1);
    while (true) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) {
        return buf[0] % bound;
      }
    }
  }
  return Math.floor(Math.random() * bound);
}

/**
 * True Fisher-Yates shuffle backed by unbiased cryptographic randomness.
 */
export function cryptoShuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = cryptoRandomInt(i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Shuffles 4 multiple-choice options while tracking the updated correctIndex.
 */
export function shuffleOptionsWithCorrectIndex(
  options: [string, string, string, string],
  correctIndex: number
): {options: [string, string, string, string]; correctIndex: number} {
  const safeCorrect =
    Number.isInteger(correctIndex) && correctIndex >= 0 && correctIndex <= 3
      ? correctIndex
      : 0;
  const tagged = options.map((text, idx) => ({
    text,
    isCorrect: idx === safeCorrect,
  }));
  const shuffled = cryptoShuffle(tagged);
  const nextCorrectIndex = shuffled.findIndex((item) => item.isCorrect);
  return {
    options: [
      shuffled[0].text,
      shuffled[1].text,
      shuffled[2].text,
      shuffled[3].text,
    ],
    correctIndex: nextCorrectIndex >= 0 ? nextCorrectIndex : 0,
  };
}
