import { sheetHeight } from "../cards.mjs";
import { NOTE_COLORS } from "../stickers.mjs";
import { isPdfDocument } from "../pdf-preview.mjs";
import { CARD_LOOKS } from "./card-look.mjs";

/**
 * The classic card style of an investigation corkboard: photos in a polaroid frame, text documents
 * on A4 with a paper clip, square sticky notes.
 *
 * A card painter draws into the CardObject's own children (shadow, frame, sprite, clip, the texts…),
 * all in the card's local space, inside the paper box `L` it's given. It never changes that box.
 */

const LOOK = CARD_LOOKS.classic;
const { paper: PAPER, docPaper: DOC_PAPER, docEdge: DOC_EDGE } = LOOK;
const SANS = LOOK.fonts.note;

/** The four corners of the paper turned by `degrees` around the card's centre and nudged by (dx, dy). */
export function turnedSheet({ left, top, fw, fh }, degrees, dx, dy) {
  const a = Math.toRadians(degrees);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [[left, top], [left + fw, top], [left + fw, top + fh], [left, top + fh]]
    .flatMap(([x, y]) => [(x * cos) - (y * sin) + dx, (x * sin) + (y * cos) + dy]);
}

/** The grey crossed-out box shown where a picture couldn't be loaded. */
export function drawPlaceholder(obj, w, h, fill = 0x8c8c8c, line = 0xbdbdbd) {
  obj.placeholder.beginFill(fill).drawRect(-w / 2, -h / 2, w, h).endFill()
    .lineStyle(Math.max(2, w / 60), line)
    .moveTo(-w / 2, -h / 2).lineTo(w / 2, h / 2).moveTo(w / 2, -h / 2).lineTo(-w / 2, h / 2);
}

/** Show the photo sprite at the image's size (or the placeholder). */
export function placePhoto(obj, w, h, { tint = 0xffffff, placeholder } = {}) {
  obj.sprite.visible = !!obj.hasTexture;
  obj.sprite.width = w;
  obj.sprite.height = h;
  obj.sprite.tint = tint;
  if ( !obj.hasTexture ) drawPlaceholder(obj, w, h, ...(placeholder ?? []));
}

/** Put the title on the photo's bottom strip, shrunk to fit. */
export function placeTitle(obj, { h, pad, strip, fw }, { size = 0.45, text = obj.card.title } = {}) {
  const stripY = (h / 2) + (strip / 2) + (pad / 2);
  const fontSize = Math.round(strip * size);
  if ( obj.titleText.style.fontSize !== fontSize ) obj.titleText.style.fontSize = fontSize;
  obj.titleText.visible = true;
  obj.titleText.text = text;
  obj.titleText.position.set(0, stripY);
  obj.titleText.scale.set(1);
  const maxTitle = fw - (2 * pad);
  if ( obj.titleText.width > maxTitle ) obj.titleText.scale.set(maxTitle / obj.titleText.width);
}

/** "Read on": a double arrow pointing down, in the ink of the text, centred on (x, y). */
function moreMark(g, x, y, body, color) {
  const w = body * 0.95;
  const d = body * 0.5;
  g.lineStyle({ width: Math.max(1, body * 0.2), color, alpha: 0.9, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
  for ( const top of [y - (body * 0.55), y + (body * 0.05)] ) g.moveTo(x - w, top).lineTo(x, top + d).lineTo(x + w, top);
  g.lineStyle(0);
}

/**
 * Show a document's typeset title and first page (or its PDF page) on the sheet.
 * @returns {{pad: number, body: number, pdf: boolean, count: number}}
 */
export function placeDocument(obj, { w, h, left, top, fw, fh }, { tint = 0xffffff } = {}) {
  const pdf = isPdfDocument(obj.card);
  const count = Math.max(1, pdf ? obj.pdfPages : obj.card.docPages.length);
  const { pad, body, banner } = obj.fitDocText(w, h, count);
  if ( pdf && obj.hasTexture ) {
    // The PDF's own first page, fitted onto the sheet: it is the paper.
    const tex = obj.sprite.texture;
    const k = Math.min(fw / tex.width, fh / tex.height);
    obj.sprite.visible = true;
    obj.sprite.tint = tint;
    obj.sprite.width = tex.width * k;
    obj.sprite.height = tex.height * k;
  } else {
    // Typeset: a written document's title and first page (a PDF not read yet shows its title).
    obj.docTitle.visible = true;
    // A poster (its page opens with a banner) is centred.
    const across = text => left + (banner ? (fw - text.width) / 2 : pad);
    obj.docTitle.position.set(across(obj.docTitle), top + pad);
    let y = top + pad + obj.docTitle.height + (body * 0.6);
    if ( !pdf && obj.hasTexture ) {
      // The page's picture, between the title and the text.
      // On a sheet cut short it shrinks, leaving room for a line or two (or the "read on" mark);
      // with hardly any left it isn't drawn at all.
      const text = Math.min(obj.docBody.text.trim() ? obj.docBody.height + (body * 0.8) : 0, body * 3.5);
      const most = top + fh - pad - ((count > 1) ? body * 1.6 : 0) - y - text;
      if ( most >= body * 3 ) {
        const size = obj.docPictureSize(fw - (2 * pad), sheetHeight(w), banner, most);
        obj.sprite.visible = true;
        obj.sprite.tint = tint;
        obj.sprite.width = size.width;
        obj.sprite.height = size.height;
        obj.sprite.position.set(0, y + (size.height / 2));
        y += size.height + (body * 0.8);
      }
    }
    obj.docBody.visible = !pdf;
    obj.docBody.position.set(across(obj.docBody), y);
    let bottom = top + fh - pad - ((count > 1) ? body * 1.6 : 0);
    const line = obj.docBody.style.lineHeight;
    const cut = obj.docBody.height > (bottom - y + (line * 0.5));
    if ( !pdf && (cut || (count > 1)) ) {
      // There's more to read than the card shows: end on a whole line, and say so under it.
      const room = body * 1.9;
      const lines = Math.max(0, Math.floor((bottom - room - y) / line));
      const end = Math.min(y + (lines * line), y + obj.docBody.height);
      moreMark(obj.clip, 0, Math.max(bottom - (room * 0.45), end + (room * 0.5)), body, obj.painter.colors.docBody);
      bottom = end;
    }
    obj.docMask.beginFill(0xffffff).drawRect(left + pad, top + pad, fw - (2 * pad), Math.max(0, bottom - top - pad)).endFill();
  }
  // A written document counts its pages at the foot (a PDF's own page shows there instead).
  if ( (count > 1) && !pdf ) {
    obj.docFoot.visible = true;
    obj.docFoot.position.set(0, top + fh - (pad * 0.6));
  }
  return { pad, body, pdf, count };
}

export default {
  id: "classic",
  fonts: LOOK.fonts,
  colors: LOOK.colors,
  tabText: () => 0xffffff,
  /** The note editor's look over a note of this colour. */
  noteEditor: color => ({ paper: color, ink: "#2b2b2b", font: SANS }),

  /** A photo in a polaroid frame, with its title on the bottom strip. */
  photo(obj, L) {
    const { w, h, left, top, fw, fh } = L;
    // Shadow: two offset translucent rects read as a soft drop shadow without a filter per card.
    obj.shadow
      .beginFill(0x000000, 0.18).drawRect(left + 3, top + 5, fw + 2, fh + 3).endFill()
      .beginFill(0x000000, 0.18).drawRect(left + 6, top + 9, fw, fh).endFill();
    obj.frame.beginFill(PAPER).lineStyle(1, LOOK.paperEdge, 1).drawRect(left, top, fw, fh).endFill();
    placePhoto(obj, w, h);
    placeTitle(obj, L);
  },

  /**
   * A sheet of A4 with the document's title and the start of its first page. More pages show as
   * sheets peeking out askew underneath, held together with a paper clip.
   */
  document(obj, L) {
    const { w, h, left, top, fw, fh } = L;
    obj.shadow
      .beginFill(0x000000, 0.18).drawRect(left + 3, top + 5, fw + 2, fh + 3).endFill()
      .beginFill(0x000000, 0.14).drawRect(left + 6, top + 9, fw, fh).endFill();
    const count = Math.max(1, isPdfDocument(obj.card) ? obj.pdfPages : obj.card.docPages.length);
    // The sheets underneath (up to two drawn), each turned a little around the centre.
    const under = [[2.4, w * 0.02, h * 0.012, LOOK.under[0]], [-1.8, -w * 0.015, h * 0.02, LOOK.under[1]]];
    for ( let i = Math.min(count - 1, under.length) - 1; i >= 0; i-- ) {
      const [deg, dx, dy, tint] = under[i];
      obj.frame.lineStyle(1, DOC_EDGE, 1).beginFill(tint).drawPolygon(turnedSheet(L, deg, dx, dy)).endFill();
    }
    obj.frame.lineStyle(1, DOC_EDGE, 1).beginFill(DOC_PAPER).drawRect(left, top, fw, fh).endFill().lineStyle(0);
    placeDocument(obj, L);
    if ( count < 2 ) return;
    // The paper clip over the top-left corner
    const cw = Math.max(6, w * 0.075);
    const ch = Math.max(14, (obj.isWritten ? sheetHeight(w) : h) * 0.13);
    const cx = left + (fw * 0.16);
    const cy = top - (ch * 0.3);
    const lw = Math.max(1.5, w * 0.012);
    obj.clip.lineStyle(lw, 0x000000, 0.2).drawRoundedRect(cx + 1.5, cy + 1.5, cw, ch, cw / 2)
      .lineStyle(lw, 0x9ea3a8, 1).drawRoundedRect(cx, cy, cw, ch, cw / 2)
      .drawRoundedRect(cx + (cw * 0.22), cy + (ch * 0.18), cw * 0.56, ch * 0.62, cw * 0.28);
  },

  /** A square of coloured paper with the note's text, shrunk until it fits. */
  note(obj, L) {
    const { left, top, fw, fh } = L;
    const color = Number.parseInt((obj.card.color ?? NOTE_COLORS[0].color).slice(1), 16);
    // The bottom edge curls off the board a little, so the shadow is deeper there.
    obj.shadow.beginFill(0x000000, 0.22)
      .drawPolygon([left + 3, top + 5, left + fw + 3, top + 5, left + fw + 1, top + fh + 8, left + 5, top + fh + 3]).endFill();
    obj.frame.beginFill(color).drawRect(left, top, fw, fh).endFill()
      // The adhesive strip along the top reads slightly darker.
      .beginFill(0x000000, 0.045).drawRect(left, top, fw, fh * 0.13).endFill();
  },

  /** The category tab: a coloured tab sticking out above the top-right corner. */
  tab(g, { x, y, w, h }, color) {
    g.beginFill(0x000000, 0.2).drawRoundedRect(x + 2, y + 2, w, h + 6, h * 0.2).endFill()
      .beginFill(color).drawRoundedRect(x, y, w, h + 6, h * 0.2).endFill();
  }
};
