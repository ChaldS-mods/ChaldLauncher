/** Keeps unknown keys of a .properties file, overriding only the keys the launcher manages. */
export function propertiesWith(base: string, values: Record<string, string>): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const line of base.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9._-]+)\s*=\s*(.*)$/.exec(line);
    if (!match || Object.prototype.hasOwnProperty.call(values, match[1]!)) continue;
    if (!seen.has(match[1]!)) { lines.push(line); seen.add(match[1]!); }
  }
  for (const [key, value] of Object.entries(values)) lines.push(`${key}=${value}`);
  return `${lines.join('\n')}\n`;
}
