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

const lastPermutationByKey = new Map<string, string>();
const MAX_LAST_PERMUTATION_ENTRIES = 500;

/**
 * Returns a cryptographically shuffled permutation of [0, 1, 2, 3] for a question
 * that is guaranteed to differ from the last permutation displayed for that question
 * (and moves the correct option to a different display slot whenever known).
 */
export function nextOptionPermutation(
  questionKey: string,
  correctIndex?: number
): [number, number, number, number] {
  const prevKey = lastPermutationByKey.get(questionKey);
  const prevPerm = prevKey ? prevKey.split(',').map(Number) : null;
  const hasValidCorrect =
    typeof correctIndex === 'number' &&
    Number.isInteger(correctIndex) &&
    correctIndex >= 0 &&
    correctIndex <= 3;
  const prevCorrectDisplayPos =
    prevPerm && hasValidCorrect ? prevPerm.indexOf(correctIndex) : -1;

  let chosen: number[] = cryptoShuffle([0, 1, 2, 3]);
  if (prevKey) {
    // First try up to 24 times to change BOTH the full permutation and the correct slot
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const candidate = cryptoShuffle([0, 1, 2, 3]);
      const candidateKey = candidate.join(',');
      if (candidateKey === prevKey) continue;
      if (
        prevCorrectDisplayPos !== -1 &&
        candidate.indexOf(correctIndex as number) === prevCorrectDisplayPos
      ) {
        continue;
      }
      chosen = candidate;
      break;
    }
    // Hard guarantee: permutation string must never equal prevKey
    if (chosen.join(',') === prevKey) {
      const rotated = [
        (prevPerm?.[1] ?? 1),
        (prevPerm?.[2] ?? 2),
        (prevPerm?.[3] ?? 3),
        (prevPerm?.[0] ?? 0),
      ];
      chosen = rotated;
    }
  }

  if (lastPermutationByKey.size >= MAX_LAST_PERMUTATION_ENTRIES) {
    const oldest = lastPermutationByKey.keys().next().value;
    if (oldest !== undefined) lastPermutationByKey.delete(oldest);
  }
  lastPermutationByKey.set(questionKey, chosen.join(','));

  return [chosen[0], chosen[1], chosen[2], chosen[3]];
}

