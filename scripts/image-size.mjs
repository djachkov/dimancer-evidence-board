/**
 * The width of a picture in a text, as a percentage of the page: it's kept in the image's own style
 * attribute (`width: 40%`), so it reads the same in a narrow window, a wide one and on a board.
 * Pure helpers, tested under Node; the editor side is scripts/editor-image.mjs.
 */

export const MIN_IMAGE_PERCENT = 5;

const declarations = style => String(style ?? "").split(";").map(d => d.trim()).filter(Boolean);
const isWidth = d => /^width\s*:/i.test(d);

/** The width set in a style attribute, in percent, or null (none, or not a percentage). */
export function imagePercent(style) {
  const m = /^width\s*:\s*([\d.]+)%/i.exec(declarations(style).find(isWidth) ?? "");
  const value = m ? Number(m[1]) : NaN;
  return (value > 0) ? Math.min(value, 100) : null;
}

/** A style attribute with its width set to this percentage (null: without one). */
export function withImagePercent(style, percent) {
  const rest = declarations(style).filter(d => !isWidth(d));
  if ( percent ) rest.push(`width: ${clampPercent(percent)}%`);
  return rest.join("; ");
}

export const clampPercent = percent => Math.min(100, Math.max(MIN_IMAGE_PERCENT, Math.round(percent)));
