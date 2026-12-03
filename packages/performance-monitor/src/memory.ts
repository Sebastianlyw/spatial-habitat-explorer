/** Rough GPU memory estimates from resource descriptions. These are ESTIMATES, never measured VRAM. */

export function estimateTextureBytes(width: number, height: number, bytesPerPixel = 4, mipmaps = true): number {
  const base = width * height * bytesPerPixel;
  return Math.round(mipmaps ? base * (4 / 3) : base);
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'N/A';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function formatNumber(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'N/A';
  return n.toLocaleString('en', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
