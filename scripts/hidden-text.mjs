/**
 * Text a GM hides from players: whole blocks (Foundry's own secret section, <section class="secret">)
 * or a run of words inside one (<span class="mb-secret">). Either gets the class "revealed" once the
 * GM shows it to the players, and loses it when they hide it again.
 *
 * Only GMs see unrevealed text. Like Foundry's own secrets it is still in the page's data on every
 * client that can see the page, so it hides a reveal from the table, not from the console.
 *
 * The string helpers here are pure, so they're tested under Node; the editor side is
 * scripts/editor-hidden.mjs.
 */

/** The class of hidden words inside a paragraph. */
export const HIDDEN_CLASS = "mb-secret";

/** The class that shows hidden text to players. */
export const REVEALED_CLASS = "revealed";

/** Everything players don't see. */
export const UNREVEALED_SELECTOR = `section.secret:not(.${REVEALED_CLASS}), span.${HIDDEN_CLASS}:not(.${REVEALED_CLASS})`;

/** Does the user see unrevealed text? */
export const seesHidden = (user = globalThis.game?.user) => !!user?.isGM;

/** A class list (space-separated string) with one class added or taken out. */
export function withClass(classes, cls, on) {
  const list = String(classes ?? "").split(/\s+/).filter(c => c && (c !== cls));
  if ( on ) list.push(cls);
  return list.join(" ");
}

/** Does a class list (space-separated string) have this class? */
export const hasClass = (classes, cls) => String(classes ?? "").split(/\s+/).includes(cls);

/**
 * Join neighbouring [key, text] pairs that share a key, so the same hidden text reads the same
 * however it's split into nodes (a paragraph split or joined around it, a mark ending inside it).
 * @param {Array<[string, string]>} entries
 * @returns {string}
 */
export function joinRuns(entries) {
  const out = [];
  for ( const [key, text] of entries ) {
    const last = out.at(-1);
    if ( last && (last[0] === key) ) last[1] += text;
    else out.push([key, text]);
  }
  return JSON.stringify(out);
}

const parser = globalThis.DOMParser ? new DOMParser() : null;

/**
 * Some HTML as this user may read it: for anyone but a GM, without the text that's still hidden.
 * Parsed into an inert document, so nothing in it loads or runs.
 * @param {string} html
 * @param {User} [user]
 */
export function visibleHTML(html, user) {
  html = String(html ?? "");
  if ( seesHidden(user) || !html.includes("secret") ) return html;
  const body = parser.parseFromString(`<body>${html}</body>`, "text/html").body;
  body.querySelectorAll(UNREVEALED_SELECTOR).forEach(e => e.remove());
  return body.innerHTML;
}
