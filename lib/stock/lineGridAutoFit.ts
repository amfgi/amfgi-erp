/** Width that shows the longest text of a column, kept between its limits. */
export function fitColumnWidth(
  texts: readonly string[],
  measure: (text: string) => number,
  { minWidth, maxWidth, padding }: { minWidth: number; maxWidth: number; padding: number },
): number {
  const longest = texts.reduce((widest, text) => (text ? Math.max(widest, measure(text)) : widest), 0);
  return Math.min(maxWidth, Math.max(minWidth, Math.ceil(longest + padding)));
}

let context: CanvasRenderingContext2D | null | undefined;

/** Text width in pixels, in the page's own font unless another family is named. */
export function measureTextWidth(
  text: string,
  { size, weight = 400, family, letterSpacing = 0 }: { size: number; weight?: number; family?: string; letterSpacing?: number },
): number {
  if (typeof document === 'undefined') return 0;
  if (context === undefined) context = document.createElement('canvas').getContext('2d');
  if (!context) return text.length * size * 0.6;
  context.font = `${weight} ${size}px ${family || getComputedStyle(document.body).fontFamily}`;
  return context.measureText(text).width + text.length * letterSpacing;
}
