// App-level upload cap shared by the R2 adapter, Convex validation, and the UI.
export const MAX_FILE_BYTES = 50 * 1024 * 1024; // ~50 MB

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes;
  let unit = "B";
  for (const next of units) {
    if (value < 1024) break;
    value = value / 1024;
    unit = next;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}
