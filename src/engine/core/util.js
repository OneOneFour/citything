// util.js: Small generic helpers: the random number generator, the JSONC parser, sums and number formatting.

/**
 * A seeded random number generator (xorshift32), so a run with the same seed plays out the same way every time.
 * The bit operations here are the algorithm itself, working on a 32-bit unsigned state.
 *
 * @param {number} seed - any number; it is turned into a 32-bit unsigned integer (0 becomes 1)
 * @returns {function(): number} a function returning the next random number in [0, 1) each time it is called
 */
export function makeRng(seed) {
  return rngFrom(rngState(seed));
}

/**
 * The starting state of the random number generator for a seed: plain data, so it can be saved with the town.
 *
 * @param {number} seed - any number (0 counts as 1)
 * @returns {{state: number}} the state
 */
export function rngState(seed) {
  return { state: (seed >>> 0) || 1 };
}

/**
 * A random number generator (xorshift32) that keeps its state in a plain object, so saving the object saves the
 * generator: the same state gives the same numbers from then on.
 *
 * @param {{state: number}} holder - where the state is kept (rngState)
 * @returns {function(): number} the next random number in [0, 1), each call
 */
export function rngFrom(holder) {
  /**
   * Advances the generator one step.
   *
   * @returns {number} the next random number in [0, 1)
   */
  function nextRandom() {
    let state = holder.state;
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    holder.state = state;
    return state / 4294967296;
  }

  return nextRandom;
}

/**
 * Parses the config files, which are JSON with comments (// and /* *\/) and trailing commas. The comments and trailing
 * commas are stripped (strings are copied untouched) and the rest goes to JSON.parse. In the page, build.js has already
 * parsed them.
 *
 * @param {string} text - the file's contents
 * @returns {*} the parsed value
 */
export function parseJsonc(text) {
  let out = '';
  let i = 0;

  /**
   * Skips whitespace and comments.
   *
   * @param {number} position - where to start skipping
   * @returns {number} the position of the next character that is neither whitespace nor part of a comment
   */
  function skipGap(position) {
    let j = position;
    while (true) {
      while (j < text.length && /\s/.test(text[j])) {
        j++;
      }
      if (text.startsWith('//', j)) {
        while (j < text.length && text[j] !== '\n') {
          j++;
        }
      } else if (text.startsWith('/*', j)) {
        const commentEnd = text.indexOf('*/', j + 2);
        if (commentEnd < 0) {
          j = text.length;
        } else {
          j = commentEnd + 2;
        }
      } else {
        return j;
      }
    }
  }

  while (i < text.length) {
    const character = text[i];
    if (character === '"') {
      // a string: copy it as it is, stepping over escaped characters
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') {
          j += 2;
        } else {
          j += 1;
        }
      }
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (text.startsWith('//', i) || text.startsWith('/*', i)) {
      i = skipGap(i);
      out += ' ';
      continue;
    }
    if (character === ',') {
      const next = skipGap(i + 1);
      if (text[next] === '}' || text[next] === ']') {
        // a trailing comma: drop it
        i = next;
        continue;
      }
    }
    out += character;
    i++;
  }
  return JSON.parse(out);
}

/**
 * The sum of an object's values.
 *
 * @param {Object<string, number>} values - e.g. a node's flows
 * @returns {number} the total
 */
export function sum(values) {
  let total = 0;
  for (const key in values) {
    total += values[key];
  }
  return total;
}

/**
 * A share written as a whole percentage, e.g. 0.856 → '86%'.
 *
 * @param {number} share - a fraction, 1 = 100%
 * @returns {string} the percentage
 */
export function percent(share) {
  return Math.round(share * 100) + '%';
}

/**
 * A price for display: whole dollars from $100 up, otherwise dollars and cents.
 *
 * @param {number} price - in dollars
 * @returns {string} e.g. '$120' or '$4.50'
 */
export function formatPrice(price) {
  if (price >= 100) {
    return `$${Math.round(price)}`;
  }
  return `$${price.toFixed(2)}`;
}

/**
 * A stable whole number from a piece of text (an id), the same on every run and every machine: FNV-1a, then mixed so
 * that ids differing only in their last character (n12, n13) land far apart.
 *
 * @param {string} text - the text, e.g. 'n12'
 * @returns {number} a whole number from 0 to 2^32 − 1
 */
export function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return hash >>> 0;
}
