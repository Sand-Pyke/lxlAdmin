export function playerDisplayName(gameName?: string | null, fallback?: string | null): string {
  return gameName?.trim() || fallback?.trim() || '';
}
