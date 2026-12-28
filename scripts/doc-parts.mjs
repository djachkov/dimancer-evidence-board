import { visibleHTML } from "./hidden-text.mjs";
import { imagePercent } from "./image-size.mjs";

/**
 * What a card shows of a text document's first page, besides its title: a page that opens with a
 * Heading 1 is a poster (WANTED, MISSING, a newspaper's front page), whose heading becomes a banner
 * across the sheet, and the page's first picture is drawn under it. Only what this user may read.
 * @param {string} html
 * @returns {{banner: string, picture: string, pictureWidth: number|null, html: string}}  pictureWidth: the
 *   share of the page (0–1) the picture was resized to, if it was; html: the page without those two
 */
export function docParts(html) {
  html = visibleHTML(html);
  if ( !/<(h1|img)\b/i.test(html) ) return { banner: "", picture: "", pictureWidth: null, html };
  const body = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  const first = body.firstElementChild;
  const banner = (first?.tagName === "H1") ? first.textContent.replace(/\s+/g, " ").trim() : "";
  if ( banner ) first.remove();
  const img = body.querySelector("img[src]");
  const picture = img?.getAttribute("src") ?? "";
  const percent = imagePercent(img?.getAttribute("style"));
  // The paragraph or figure that only held the picture goes with it.
  const holder = img?.closest("figure, p");
  (holder && !holder.textContent.trim() ? holder : img)?.remove();
  return { banner, picture, pictureWidth: percent ? percent / 100 : null, html: body.innerHTML };
}
