/**
 * A random key that identifies one save attempt, so pressing a button twice
 * (or retrying after a network error) never saves twice.
 * Works without HTTPS too (crypto.randomUUID needs a secure page).
 */
export function newKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
