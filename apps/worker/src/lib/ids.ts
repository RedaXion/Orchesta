/**
 * Generates a time-sortable unique identifier with a short semantic prefix.
 * Example: prj_01j9abc..., tsk_01j9abc..., aud_01j9abc...
 */
export function newId(prefix: string): string {
  const ts = Date.now().toString(36).padStart(9, '0');
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${ts}_${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
