const FALLBACK = ['#70433a', '#455c57', '#5a3547', '#72522d', '#3f5963', '#68444b', '#486453', '#6c4936', '#4b466e', '#5d3038', '#526343', '#395d70'];
export const fallbackColor = (title: string) => FALLBACK[[...title].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7) % FALLBACK.length];

const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrastToCream = (rgb: number[]) => (luminance([255, 250, 242]) + 0.05) / (luminance(rgb) + 0.05);

// Mittelwert, kräftige Farben zählen mehr; danach so weit abdunkeln, dass helle Schrift lesbar bleibt.
export function spineColor(pixels: ArrayLike<number>): string {
  const total = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const w = (Math.max(...rgb) - Math.min(...rgb)) ** 2 + 20;
    rgb.forEach((v, c) => (total[c] += v * w));
    weight += w;
  }
  let color = total.map((v) => v / weight);
  while (contrastToCream(color.map(Math.floor)) < 5) color = color.map((v) => v * 0.95);
  return `#${color.map((v) => Math.floor(v).toString(16).padStart(2, '0')).join('')}`;
}

export async function coverColor(cover: string): Promise<string | null> {
  const img = new Image();
  img.src = `/api/cover/${cover}`;
  try {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 36;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 24, 36);
    return spineColor(ctx.getImageData(0, 0, 24, 36).data);
  } catch {
    return null; // kein Cover vorhanden
  }
}
