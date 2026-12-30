// Accepts a bare manager ID or any FPL URL containing /entry/<id>.
export function parseManagerId(input: string): string | null {
  const text = input.trim();
  return /^\d+$/.test(text)
    ? text
    : (text.match(/\/entry\/(\d+)/)?.[1] ?? null);
}
