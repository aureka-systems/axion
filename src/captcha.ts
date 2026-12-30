import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Leading zero bits the browser has to find. Takes it a second or less. */
export const DIFFICULTY = 14;
const LIFETIME = 2 * 60 * 60 * 1000;

/**
 * An invisible captcha without a third party: the browser solves a small
 * computing task in the background while the customer types. public/captcha.js
 * is the other half.
 */
export class Captcha {
  readonly #key = randomBytes(32);
  /** Solved challenges and when they expire, so that each works only once. */
  readonly #spent = new Map<string, number>();

  #sign(value: string): string {
    return createHmac('sha256', this.#key).update(value).digest('base64url');
  }

  challenge(): string {
    const value = `${randomBytes(12).toString('base64url')}.${Date.now() + LIFETIME}`;
    return `${value}.${this.#sign(value)}`;
  }

  /** Expects "<challenge>:<nonce>". */
  verify(solution: string): boolean {
    const [challenge = '', nonce] = solution.split(':');
    const [id, expiry, signature = ''] = challenge.split('.');
    if (nonce === undefined) return false;
    const expected = Buffer.from(this.#sign(`${id}.${expiry}`));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;

    const now = Date.now();
    if (Number(expiry) < now || this.#spent.has(challenge)) return false;
    const hash = createHash('sha256').update(solution).digest();
    if (Math.clz32(hash.readUInt32BE(0)) < DIFFICULTY) return false;

    for (const [old, expires] of this.#spent) if (expires < now) this.#spent.delete(old);
    this.#spent.set(challenge, Number(expiry));
    return true;
  }
}
