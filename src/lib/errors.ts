/**
 * Tauri's invoke() rejects with a plain string (not an Error), so a naive
 * `err instanceof Error` check hides the real message. Handle every shape.
 */
export function errorText(err: unknown, fallback: string): string {
  if (typeof err === "string" && err.trim()) return err;
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object") {
    const m = (err as { message?: unknown }).message;
    if (typeof m === "string" && m) return m;
    try {
      return JSON.stringify(err);
    } catch {
      /* fall through */
    }
  }
  return fallback;
}
