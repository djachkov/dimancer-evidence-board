/**
 * Pure helpers for the Evidence Journal (POC): a world JournalEntry whose pages (type
 * "dimancer_board.evidence") hold evidence that may or may not be pinned on boards.
 *
 * A board card linked to a page keeps its own copy of the page's content (title, image, pages,
 * hidden), kept in step both ways by journal-sync.mjs. The diffs here return only what differs, so a
 * mirrored write never bounces back.
 *
 * No Foundry globals in this file, so it can be tested under Node.
 */

/** The page subtype, as Foundry stores a module-declared type. */
export const EVIDENCE_TYPE = "dimancer_board.evidence";

/** What a piece of evidence is: a picture, or a text document of one or more pages. */
export const EVIDENCE_KINDS = Object.freeze(["image", "document"]);

/** Mirrors CONST.DOCUMENT_OWNERSHIP_LEVELS. */
export const LEVELS = Object.freeze({ INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 });

/** Is a page hidden from players? Hidden = nobody but the GM (ownership default NONE). */
export function isPageHidden(ownership) {
  return (ownership?.default ?? LEVELS.INHERIT) === LEVELS.NONE;
}

/**
 * The ownership update that hides or reveals a page.
 * - Hidden: the whole ownership replaced by {default: NONE}, so every per-user entry goes too (the
 *   server gives a page's creator an explicit OWNER entry, which would otherwise keep it visible to
 *   them). Foundry rejects deleting single ownership entries, hence the replacement.
 * - Revealed: inherit from the journal (whose default is OWNER, so players can edit it).
 * @param {boolean} hidden
 * @param {(value: object) => unknown} replace  The replacement operator (`_replace` in Foundry)
 */
export function accessUpdate(hidden, replace) {
  if ( hidden ) return { ownership: replace({ default: LEVELS.NONE }) };
  return { "ownership.default": LEVELS.INHERIT };
}

/**
 * A page as a list item, card-shaped so the evidence list helpers (listRows, sortCards) take it.
 * @param {object} page   A JournalEntryPage (or its source data)
 * @param {Array<{sceneId: string, sceneName: string, cardId: string}>} [placements]
 */
export function pageItem(page, placements = []) {
  const sys = page.system ?? {};
  return {
    id: page.id ?? page._id,
    uuid: page.uuid ?? null,
    kind: EVIDENCE_KINDS.includes(sys.kind) ? sys.kind : "image",
    title: String(page.name ?? ""),
    src: String(page.src ?? ""),
    notes: String(sys.notes ?? ""),
    category: sys.category || null,
    folder: sys.folder || null,
    link: sys.link || null,
    attachedTo: sys.attachedTo || null,
    author: sys.author || null,
    created: Number.isFinite(sys.created) ? sys.created : 0,
    sort: Number.isFinite(page.sort) ? page.sort : 0,
    hidden: isPageHidden(page.ownership),
    docPages: Array.isArray(sys.pages) ? sys.pages.filter(p => typeof p === "string") : [],
    placements
  };
}

/** Pages in journal order (by sort, then title). */
export function journalOrder(items) {
  return [...items].sort((a, b) => (a.sort - b.sort) || a.title.localeCompare(b.title));
}

/**
 * Where each page is pinned: every card on the given boards that links to a page.
 * @param {Array<{sceneId: string, sceneName: string, cards: Record<string, object>}>} boards
 * @returns {Map<string, Array<{sceneId: string, sceneName: string, cardId: string}>>}  by page UUID
 */
export function placementIndex(boards) {
  const index = new Map();
  for ( const { sceneId, sceneName, cards } of boards ) {
    for ( const [cardId, card] of Object.entries(cards ?? {}) ) {
      const uuid = card?.page;
      if ( !uuid || (typeof uuid !== "string") ) continue;
      if ( !index.has(uuid) ) index.set(uuid, []);
      index.get(uuid).push({ sceneId, sceneName, cardId: card.id ?? cardId });
    }
  }
  return index;
}

/** The fields a linked card mirrors from its page. */
const MIRRORED = ["title", "src", "hidden", "docPages"];

const same = (a, b) => (Array.isArray(a) && Array.isArray(b))
  ? ((a.length === b.length) && a.every((v, i) => v === b[i]))
  : (a === b);

/**
 * What a linked card must change to match its page.
 * @param {object} card   A normalised card
 * @param {object} item   The page as a list item (pageItem)
 * @returns {Record<string, unknown>}  A card patch (empty when already in step)
 */
export function cardPatchFromPage(card, item) {
  const patch = {};
  for ( const key of MIRRORED ) {
    // Only a text document carries pages (an image card always normalises them to []).
    if ( (key === "docPages") && (card.kind !== "document") ) continue;
    if ( !same(card[key], item[key]) ) patch[key] = item[key];
  }
  return patch;
}

/**
 * What a page must change to match a linked card that was just edited on a board.
 * @param {object} item   The page as a list item (pageItem)
 * @param {object} card   The card, normalised
 * @returns {{update: Record<string, unknown>, hidden?: boolean}}  A page update for the content
 *   fields, plus the wanted hidden state when it differs (only a GM may apply that)
 */
export function pagePatchFromCard(item, card) {
  const update = {};
  if ( card.title && (card.title !== item.title) ) update.name = card.title;
  if ( card.src && (card.src !== item.src) ) update.src = card.src;
  if ( (card.kind === "document") && !same(card.docPages, item.docPages) ) update["system.pages"] = [...card.docPages];
  const result = { update };
  if ( card.hidden !== item.hidden ) result.hidden = card.hidden;
  return result;
}

/**
 * Creation data for an evidence page.
 * @param {object} data
 * @param {string} data.title     Required by Foundry: callers pass a fallback for untitled evidence
 * @param {boolean} [data.hidden]
 * @param {"image"|"document"} [data.kind]
 * @param {string|null} [data.attachedTo]  The page a note belongs to
 * @param {string[]} [data.docPages]  A text document's pages (HTML each); a new one gets one blank page
 *   A document with a `src` is a PDF: its pages are the file's, so it has no written pages.
 */
export function evidencePageData({ title, src = "", link = null, author = null, created = 0,
  category = null, folder = null, hidden = false, sort, kind = "image", docPages, attachedTo = null } = {}) {
  const document = kind === "document";
  const system = { kind: document ? "document" : "image", category, folder, link, author, created, attachedTo };
  if ( document && !src ) system.pages = docPages?.length ? [...docPages] : [""];
  const data = {
    name: title,
    type: EVIDENCE_TYPE,
    src: src || null,
    system,
    ownership: { default: hidden ? LEVELS.NONE : LEVELS.INHERIT }
  };
  if ( Number.isFinite(sort) ) data.sort = sort;
  return data;
}

/* -------------------------------------------- */
/*  Notes: text documents attached to a piece   */
/* -------------------------------------------- */

/** A picture: an image or a PDF (not a text written here). */
export const isPicture = item => (item?.kind !== "document") || !!item?.src;

/**
 * The pieces that can carry notes: everything but a note itself (a text document attached to a
 * piece that's still there).
 * @param {object[]} items  Page items of one journal
 * @returns {Set<string>}   Their ids
 */
export function noteHosts(items) {
  const ids = new Set(items.map(i => i.id));
  return new Set(items.filter(i => isPicture(i) || !i.attachedTo || !ids.has(i.attachedTo)).map(i => i.id));
}

/**
 * Is this item a note shown beside its piece (rather than on its own)? Only while the piece it
 * names is still there: a note whose piece is gone reads as a separate document.
 * @param {object} item     A page item
 * @param {Map<string, object>|Set<string>} hosts  The ids of the pieces that can carry notes
 */
export function isAttachedNote(item, hosts) {
  return (item?.kind === "document") && !item.src && !!item.attachedTo && hosts.has(item.attachedTo);
}

/**
 * Each piece's notes, in journal order.
 * @param {object[]} items  Page items of one journal
 * @returns {Map<string, object[]>}  piece id → its notes
 */
export function notesByPiece(items) {
  const hosts = noteHosts(items);
  const out = new Map();
  for ( const item of journalOrder(items) ) {
    if ( !isAttachedNote(item, hosts) ) continue;
    if ( !out.has(item.attachedTo) ) out.set(item.attachedTo, []);
    out.get(item.attachedTo).push(item);
  }
  return out;
}

/** Does some HTML hold anything (text, a picture, a rule or a table)? */
export function hasContent(html) {
  html = String(html ?? "");
  if ( /<(img|hr|table)\b/i.test(html) ) return true;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;|\s/g, "").length > 0;
}

/**
 * What to do with a page's old notes, from before notes were documents of their own:
 * - a text document takes them as its last page;
 * - a picture gets them as a note (a text document attached to it).
 * @param {object} source  The page's source data
 * @returns {{update: object, note?: object}|null}  The page update, plus the note's creation data
 *   (without title, sort or ownership) for a picture; null when there's nothing to move
 */
export function notesMigration(source) {
  const sys = source?.system ?? {};
  if ( !hasContent(sys.notes) ) return null;
  const notes = String(sys.notes);
  const item = { kind: sys.kind, src: source.src };
  if ( !isPicture(item) ) {
    const pages = Array.isArray(sys.pages) ? sys.pages.filter(p => typeof p === "string") : [];
    return { update: { "system.notes": "", "system.pages": [...pages, notes] } };
  }
  return {
    update: { "system.notes": "" },
    note: {
      kind: "document", docPages: [notes], attachedTo: source._id ?? source.id,
      author: sys.author || null, created: Number.isFinite(sys.created) ? sys.created : 0,
      hidden: isPageHidden(source.ownership)
    }
  };
}

/**
 * Where a note goes on a board beside its picture's card: to the right of it, each one a little
 * lower than the one before.
 * @param {{x: number, y: number, width: number, height: number}} card  The picture's card
 * @param {number} index  Which of the notes being placed
 * @returns {{x: number, y: number}}  The note card's centre
 */
export function noteSlot(card, index = 0) {
  const gap = 60;
  const w = 210;
  return { x: card.x + card.width + gap + (w / 2) + (index * 30), y: card.y + (card.height / 2) + (index * 60) };
}

/* -------------------------------------------- */
/*  Evidence journals                           */
/* -------------------------------------------- */

/** The looks a journal (and the cards in it) can have, chosen when it's created. */
export const JOURNAL_STYLES = Object.freeze(["classic", "parchment", "holo"]);

/** A journal's style, from its flag (journals from before styles existed are classic). */
export function journalStyle(flag) {
  return JOURNAL_STYLES.includes(flag?.style) ? flag.style : "classic";
}

/**
 * Who may use a new journal.
 * - Shared: every player owns it (adds, edits and files evidence), like the first journal.
 * - Private: only its creator (the GM always sees everything, so a GM's private journal is theirs alone).
 * @param {{shared: boolean, userId: string, isGM: boolean}} options
 */
export function journalOwnership({ shared, userId, isGM }) {
  if ( shared ) return { default: LEVELS.OWNER };
  const ownership = { default: LEVELS.NONE };
  if ( !isGM && userId ) ownership[userId] = LEVELS.OWNER;
  return ownership;
}

/**
 * The journal a user's evidence goes to: the one they marked as their default, while they can still
 * add to it; otherwise the first journal they can add to.
 * @param {Array<{id: string, editable: boolean}>} journals  In display order
 * @param {string|null} preferred   The id the user marked
 * @returns {string|null}
 */
export function pickDefaultJournal(journals, preferred) {
  const marked = journals.find(j => (j.id === preferred) && j.editable);
  return (marked ?? journals.find(j => j.editable))?.id ?? null;
}

/**
 * Creation data for a page moved into another journal: the same evidence, without the folder (folders
 * belong to a journal) and with the category only if the new journal has it.
 * @param {object} source        The page's source data (toObject())
 * @param {Set<string>} categories  The category ids the target journal has
 * @param {number} sort
 */
export function movedPageData(source, categories, sort) {
  const system = { ...(source.system ?? {}), folder: null };
  if ( system.category && !categories.has(system.category) ) system.category = null;
  return {
    name: source.name,
    type: source.type,
    src: source.src ?? null,
    system,
    ownership: { default: isPageHidden(source.ownership) ? LEVELS.NONE : LEVELS.INHERIT },
    sort
  };
}
