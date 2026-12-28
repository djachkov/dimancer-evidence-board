import { MODULE_ID, t } from "./constants.mjs";
import { cardDelete, cardUpdate, isEvidence } from "./cards.mjs";
import { linkDelete, linksOf, orphanPinsUpdate } from "./links.mjs";
import { boardCards, boardLinks, canEditBoard, canEditCard, getCard, isBoard } from "./permissions.mjs";
import {
  EVIDENCE_TYPE, accessUpdate, evidencePageData, hasContent, isPageHidden, isPicture, journalOrder, journalOwnership,
  journalStyle, movedPageData, noteSlot, notesMigration, pageItem, pickDefaultJournal, placementIndex
} from "./journal-pages.mjs";
import { emit, onSocket } from "./socket.mjs";
import { categoriesOf } from "./organize-actions.mjs";
import { promptJournalOptions } from "./create-journal-dialog.mjs";

/**
 * Evidence journals, Foundry side: finding, creating and choosing them, and creating, hiding,
 * placing, moving and deleting their pages.
 *
 * A journal is an ordinary JournalEntry flagged as an evidence journal (with the style it was
 * created in) and pinned to the EvidenceJournalSheet. There can be several: shared ones every player
 * owns, and private ones only their creator (and the GM) can open. Each user marks one as their
 * default (a User flag); evidence they file from a board goes there. A hidden page is GM-only
 * (ownership NONE), which the server enforces for edits and the UI for viewing.
 */

export const SHEET_ID = `${MODULE_ID}.EvidenceJournalSheet`;

/** A journal's data version: 3 since notes became text documents attached to their picture. */
const JOURNAL_VERSION = 3;

export const isEvidenceJournal = entry => !!entry?.flags?.[MODULE_ID]?.evidenceJournal;
export const isEvidencePage = page => page?.type === EVIDENCE_TYPE;

/** The look a journal was created with. */
export const journalStyleOf = entry => journalStyle(entry?.flags?.[MODULE_ID]?.evidenceJournal);

/** The evidence journals this user can open, in sidebar order. */
export function evidenceJournals(user = game.user) {
  return (game.journal?.contents ?? [])
    .filter(e => isEvidenceJournal(e) && (user.isGM || e.testUserPermission(user, "OBSERVER")))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
}

/** Can this user add evidence to (and organise) a journal? */
export function canEditJournal(entry = defaultJournal(), user = game.user) {
  return !!entry && entry.testUserPermission(user, "OWNER");
}

/** The journal a user's filed evidence goes to (see pickDefaultJournal), or null. */
export function defaultJournal(user = game.user) {
  const journals = evidenceJournals(user);
  const id = pickDefaultJournal(journals.map(e => ({ id: e.id, editable: canEditJournal(e, user) })),
    user.getFlag(MODULE_ID, "defaultJournal") ?? null);
  return journals.find(e => e.id === id) ?? null;
}

/** Is this the journal the current user marked as their default (or falls back to)? */
export const isDefaultJournal = entry => !!entry && (defaultJournal()?.id === entry.id);

/** Mark a journal as this user's default. */
export async function setDefaultJournal(entry) {
  if ( !entry || !canEditJournal(entry) ) return;
  await game.user.setFlag(MODULE_ID, "defaultJournal", entry.id);
  refreshJournalViews();
}

/** The world's (first) evidence journal for this user: their default, else the first they can open. */
export function getEvidenceJournal() {
  return defaultJournal() ?? evidenceJournals()[0] ?? null;
}

/** Re-render what shows journals: open evidence sheets, the board controls, the Journal sidebar. */
export const refreshJournalViews = foundry.utils.debounce(() => {
  for ( const app of foundry.applications.instances.values() ) {
    if ( app.isEvidenceJournalSheet && app.rendered ) app.render();
  }
  if ( isBoard(canvas?.scene) ) ui.controls?.render({ reset: false });
  if ( ui.journal?.rendered ) ui.journal.render();
}, 50);

export const canSeePage = (page, user = game.user) => !!page && page.testUserPermission(user, "OBSERVER");
export const canEditPage = (page, user = game.user) => !!page && page.testUserPermission(user, "OWNER");

/** Creation data for a journal. */
function journalData({ name, style, shared, userId, isGM }) {
  return {
    name: name || t("Journal.DefaultName"),
    ownership: journalOwnership({ shared, userId, isGM }),
    flags: { core: { sheetClass: SHEET_ID }, [MODULE_ID]: { evidenceJournal: { version: JOURNAL_VERSION, style: journalStyle({ style }) } } }
  };
}

/** Requests for a GM to create a journal for a player, by request id. */
const pendingCreates = new Map();

/**
 * Create an evidence journal. Players can't create journal entries by default (it's a Trusted
 * permission), so a player without it asks an active GM, whose client creates it for them.
 * @param {{name?: string, style?: string, shared?: boolean, makeDefault?: boolean}} [options]
 * @returns {Promise<JournalEntry|null>}
 */
export async function createEvidenceJournal({ name, style = "classic", shared = true, makeDefault = false } = {}) {
  let entry = null;
  const data = { name, style, shared, userId: game.user.id, isGM: game.user.isGM };
  if ( game.user.isGM || game.user.can("JOURNAL_CREATE") ) {
    entry = await JournalEntry.implementation.create(journalData(data));
  } else {
    if ( !game.users.activeGM ) {
      ui.notifications.warn(t("Journal.NeedGM"));
      return null;
    }
    const requestId = foundry.utils.randomID();
    const id = await new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingCreates.delete(requestId);
        resolve(null);
      }, 15000);
      pendingCreates.set(requestId, id => {
        clearTimeout(timer);
        resolve(id);
      });
      emit("createJournal", { requestId, name, style, shared });
    });
    pendingCreates.delete(requestId);
    entry = id ? game.journal.get(id) : null;
    if ( !entry ) ui.notifications.error(t("Journal.CreateFailed"));
  }
  if ( entry && makeDefault ) await setDefaultJournal(entry);
  return entry;
}

/** Socket handlers: the active GM creates journals players ask for, and tells them which. */
export function registerJournalSocket() {
  onSocket("createJournal", async ({ requestId, name, style, shared }, senderId) => {
    if ( !game.users.activeGM?.isSelf ) return;
    const sender = game.users.get(senderId);
    if ( !sender ) return;
    let id = null;
    try {
      const entry = await JournalEntry.implementation.create(journalData({
        name: String(name ?? "").slice(0, 120), style, shared: !!shared, userId: sender.id, isGM: sender.isGM
      }));
      id = entry?.id ?? null;
    } catch(err) {
      console.error(`${MODULE_ID} | creating a journal for ${sender.name}`, err);
    }
    emit("journalCreated", { requestId, id, userId: sender.id });
  });
  onSocket("journalCreated", ({ requestId, id, userId }) => {
    if ( userId !== game.user.id ) return;
    // The entry's own creation may reach this client just after the reply.
    const resolve = pendingCreates.get(requestId);
    if ( !resolve ) return;
    if ( !id || game.journal.get(id) ) return resolve(id);
    Hooks.once("createJournalEntry", () => resolve(id));
  });
}

/**
 * Ask for a new journal (name, style, who can use it), create it and open it.
 * @returns {Promise<JournalEntry|null>}
 */
export async function promptNewJournal({ open = true } = {}) {
  const choice = await promptJournalOptions({ hasDefault: !!defaultJournal() });
  if ( !choice ) return null;
  const entry = await createEvidenceJournal(choice);
  if ( entry && open ) entry.sheet.render({ force: true });
  return entry;
}

/**
 * Open an evidence journal, optionally at one page: the given one, else the user's default, else the
 * first they can open. With none at all, offer to create one.
 */
export async function openEvidenceJournal({ pageId, entry } = {}) {
  entry ??= getEvidenceJournal();
  if ( !entry ) {
    entry = await promptNewJournal({ open: false });
    if ( !entry ) return null;
  }
  if ( !entry.visible ) return ui.notifications.warn(t("Journal.NoAccess"));
  return entry.sheet.render({ force: true, pageId });
}

/**
 * The journal to file into, creating one first (asking) when the user has none they can add to.
 * @returns {Promise<JournalEntry|null>}
 */
export async function journalToFileInto() {
  return defaultJournal() ?? promptNewJournal({ open: false });
}

/** The journal's evidence pages, unsorted. */
export const evidencePages = entry => entry?.pages.contents.filter(isEvidencePage) ?? [];

/** Where every page is pinned, across all board scenes: page UUID → [{sceneId, sceneName, cardId}]. */
export function boardPlacements() {
  return placementIndex(game.scenes.filter(isBoard).map(s => ({ sceneId: s.id, sceneName: s.name, cards: boardCards(s) })));
}

/** The journal's pages as list items, in journal order, with their placements. */
export function journalItems(entry, index = boardPlacements()) {
  return journalOrder(evidencePages(entry).map(p => pageItem(p, index.get(p.uuid) ?? [])));
}

/** The next page sort value, after every page already there. */
function nextSort(entry) {
  const sorts = entry.pages.contents.map(p => p.sort);
  return (sorts.length ? Math.max(...sorts) : 0) + CONST.SORT_INTEGER_DENSITY;
}

/**
 * Add evidence to the journal.
 * @param {object} data   {title, src, notes, link, category, folder}, or for a text document
 *   {kind: "document", docPages: [html, …], title, notes, …}
 * @param {object} [options]
 * @param {boolean} [options.hidden]  GM only; players' evidence is always revealed
 * @returns {Promise<JournalEntryPage|null>}
 */
export async function createEvidencePage(data, { hidden = false, entry = defaultJournal() } = {}) {
  if ( !entry || !canEditJournal(entry) ) return null;
  const pageData = evidencePageData({
    ...data,
    title: data.title || t(data.kind === "document" ? "Document.Untitled" : "Card.Untitled"),
    hidden: game.user.isGM && hidden,
    author: game.user.id,
    created: Date.now(),
    sort: nextSort(entry)
  });
  const [page] = await entry.createEmbeddedDocuments("JournalEntryPage", [pageData]);
  return page ?? null;
}

/** Hide a page from players, or reveal it (GM). Linked cards follow (journal-sync.mjs). */
export async function setPageHidden(page, hidden) {
  if ( !game.user.isGM || !page ) return;
  if ( isPageHidden(page.ownership) === hidden ) return;
  await page.update(accessUpdate(hidden, _replace));
}

/** Remove cards from a board scene, with their threads, in one update. */
export async function removeCards(scene, cardIds) {
  if ( !cardIds.length ) return;
  const links = boardLinks(scene);
  const threads = linksOf(links, cardIds).map(l => l.id);
  await scene.update({ ...orphanPinsUpdate(links, threads, _del, cardIds), ...cardDelete(cardIds, _del), ...linkDelete(threads, _del) });
}

/** The cards on any board this user can edit that show a page, grouped by scene. */
function editablePlacements(uuid) {
  const out = new Map();
  for ( const p of boardPlacements().get(uuid) ?? [] ) {
    const scene = game.scenes.get(p.sceneId);
    const card = scene && getCard(scene, p.cardId);
    if ( !card || !canEditCard(scene, card) ) continue;
    if ( !out.has(scene) ) out.set(scene, []);
    out.get(scene).push(card);
  }
  return out;
}

/**
 * Delete a piece of evidence. With `fromBoards`, the cards showing it go too (on the boards this
 * user can edit); otherwise they stay as plain cards.
 */
export async function deleteEvidence(page, { fromBoards = false } = {}) {
  if ( !canEditPage(page) ) return;
  // A picture's notes are part of it.
  for ( const note of notesOf(page) ) await deleteEvidence(note, { fromBoards });
  const placed = editablePlacements(page.uuid);
  for ( const [scene, cards] of placed ) {
    if ( fromBoards ) await removeCards(scene, cards.map(c => c.id));
    else {
      const update = {};
      for ( const c of cards ) Object.assign(update, cardUpdate(c.id, { page: null }));
      await scene.update(update);
    }
  }
  await page.delete();
}

/**
 * Pin a page on the board being viewed, at a point (default: the middle of the view). It isn't
 * copied into a new page: the card links to this one.
 */
export async function placeOnBoard(page, point = {}) {
  const scene = canvas.scene;
  if ( !isBoard(scene) || !canEditBoard(scene) ) return ui.notifications.warn(t("Journal.NoBoard"));
  if ( !canSeePage(page) ) return null;
  const document = page.system.kind === "document";
  return canvas.board.addCard({
    kind: document ? "document" : "image",
    // A PDF document keeps its file as src; a written one has none.
    src: document ? (page.src || "") : (page.src || "icons/svg/book.svg"),
    docPages: (document && !page.src) ? [...page.system.pages] : undefined,
    title: page.name,
    link: page.system.link,
    page: page.uuid,
    hidden: isPageHidden(page.ownership),
    x: point.x,
    y: point.y
  });
}

/**
 * Add an existing board card to a journal (default: the user's default journal): a new page from its
 * content, then link the card.
 */
export async function linkCardToJournal(scene, cardId, entry = defaultJournal()) {
  const card = getCard(scene, cardId);
  if ( !card || !isEvidence(card) || card.page || !canEditCard(scene, card) ) return null;
  const page = await createEvidencePage(
    { title: card.title, src: card.src, link: card.link, kind: card.kind, docPages: card.docPages },
    { hidden: card.hidden, entry }
  );
  if ( !page ) return null;
  await scene.update(cardUpdate(cardId, { page: page.uuid }));
  // Notes written on a card from before notes were documents: kept, as a note on the new page (or,
  // for a text document, its last page).
  if ( hasContent(card.notes) ) {
    if ( isPicture(pageItem(page)) ) await addNote(page, { docPages: [card.notes], title: t("Notes.Default"), hidden: isPageHidden(page.ownership) });
    else await page.update({ "system.pages": [...page.system.pages, card.notes] });
  }
  return page;
}

/** Add every unlinked evidence card of a board to a journal (default: the user's default). */
export async function linkBoardToJournal(scene, entry = defaultJournal()) {
  if ( !entry ) return 0;
  const cards = Object.values(boardCards(scene)).map(c => getCard(scene, c.id)).filter(c => isEvidence(c) && !c.page);
  for ( const c of cards ) await linkCardToJournal(scene, c.id, entry);
  return cards.length;
}

/**
 * Start a new text document in a journal (default: the user's default; a GM's starts hidden), and
 * open the journal on it so it can be written. On a board, with `place`, it's also pinned there.
 */
export async function newDocument({ place = false, point, entry } = {}) {
  entry ??= await journalToFileInto();
  if ( !entry ) return null;
  if ( !canEditJournal(entry) ) return ui.notifications.warn(t("Journal.NoAccess"));
  const page = await createEvidencePage({ kind: "document", title: t("Document.Untitled") }, { hidden: game.user.isGM && !place, entry });
  if ( !page ) return null;
  if ( place ) await placeOnBoard(page, point);
  await openEvidenceJournal({ entry, pageId: page.id });
  return page;
}

/**
 * Move a page into another journal: a copy there, the cards showing it re-linked (on every board
 * this user can edit; a GM's, all of them), then the old page deleted. Cards someone else pinned on
 * a board this user can't edit become plain cards, as when a page is deleted.
 * @returns {Promise<JournalEntryPage|null>}  The page in its new journal
 */
export async function movePage(page, target, { attachedTo = null } = {}) {
  if ( !isEvidencePage(page) || !target || (page.parent === target) ) return null;
  if ( !canEditPage(page) || !canEditJournal(target) ) return null;
  const categories = new Set(categoriesOf(journalOrganizer(target)).map(c => c.id));
  const data = movedPageData(page.toObject(), categories, nextSort(target));
  // A note moved on its own (not with its picture) arrives as a separate document.
  data.system.attachedTo = attachedTo;
  const notes = notesOf(page);
  const [moved] = await target.createEmbeddedDocuments("JournalEntryPage", [data]);
  if ( !moved ) return null;
  for ( const note of notes ) await movePage(note, target, { attachedTo: moved.id });
  for ( const p of boardPlacements().get(page.uuid) ?? [] ) {
    const scene = game.scenes.get(p.sceneId);
    const card = scene && getCard(scene, p.cardId);
    if ( !card || (!game.user.isGM && !canEditCard(scene, card)) ) continue;
    await scene.update(cardUpdate(card.id, { page: moved.uuid }), { dimancerMirror: true });
  }
  await page.delete();
  return moved;
}

/**
 * Unlink board cards from pages that are gone, so they become plain cards that can be filed again.
 * `isGone(uuid)` says which page links to drop. A GM changes every board; others only cards they
 * can edit.
 * @returns {Promise<number>}  How many cards were unlinked
 */
export async function unlinkCards(isGone) {
  let count = 0;
  for ( const scene of game.scenes.filter(isBoard) ) {
    const update = {};
    for ( const c of Object.values(boardCards(scene)) ) {
      const card = getCard(scene, c.id);
      if ( !card?.page || !isGone(card.page) ) continue;
      if ( !game.user.isGM && !canEditCard(scene, card) ) continue;
      Object.assign(update, cardUpdate(card.id, { page: null }));
      count++;
    }
    if ( foundry.utils.isEmpty(update) ) continue;
    try {
      await scene.update(update, { dimancerMirror: true });
    } catch(err) {
      console.warn(`${MODULE_ID} | unlink cards`, err);
    }
  }
  return count;
}

/** Unlink cards whose page no longer exists anywhere (a GM sees every journal, so only a GM can tell). */
export function unlinkMissingPages() {
  if ( !game.user.isGM ) return Promise.resolve(0);
  return unlinkCards(uuid => !fromUuidSync(uuid, { strict: false }));
}

/* -------------------------------------------- */
/*  Notes                                       */
/* -------------------------------------------- */

/** The piece (a picture, PDF or text document) a note is attached to, or null for a separate document. */
export function hostOf(page) {
  const id = page?.system?.attachedTo;
  if ( !id || (page.system.kind !== "document") || page.src ) return null;
  const host = page.parent?.pages.get(id);
  if ( !isEvidencePage(host) || (host === page) ) return null;
  // A note carries no notes of its own.
  const isNote = !isPicture(pageItem(host)) && !!host.system.attachedTo && page.parent.pages.has(host.system.attachedTo);
  return isNote ? null : host;
}

/** A piece's notes, in journal order. */
export function notesOf(host) {
  if ( !isEvidencePage(host) || hostOf(host) ) return [];
  return evidencePages(host.parent).filter(p => hostOf(p) === host)
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
}

/**
 * Write a new note on a piece: a text document attached to it, for everyone who can see the piece.
 * @param {JournalEntryPage} host
 * @param {object} [options]
 * @param {boolean} [options.hidden]  Only for GMs (a player's note never is)
 */
export async function addNote(host, { title, docPages, hidden = false } = {}) {
  if ( !isEvidencePage(host) || hostOf(host) ) return null;
  hidden = hidden && game.user.isGM;
  title ??= t(hidden ? "Notes.NewHidden" : "Notes.New");
  return createEvidencePage({ kind: "document", title, docPages, attachedTo: host.id }, { hidden, entry: host.parent });
}

/** Make a note a separate document, filed where its picture is. */
export async function detachNote(note) {
  const picture = hostOf(note);
  if ( !picture || !canEditPage(note) ) return;
  await note.update({
    "system.attachedTo": null, "system.folder": picture.system.folder ?? null, "system.category": picture.system.category ?? null
  });
}

/** Attach a separate text document to a piece in its journal, as one of its notes. */
export async function attachNote(page, picture) {
  if ( !canEditPage(page) || (page.system.kind !== "document") || page.src ) return;
  if ( !isEvidencePage(picture) || (picture.parent !== page.parent) || (picture === page) || hostOf(picture) ) return;
  if ( notesOf(page).length ) return;
  await page.update({ "system.attachedTo": picture.id, "system.folder": null, "system.category": null });
}

/** The cards on a board that show a page. */
function cardsShowing(scene, uuid) {
  return (boardPlacements().get(uuid) ?? []).filter(p => p.sceneId === scene?.id).map(p => getCard(scene, p.cardId)).filter(Boolean);
}

/**
 * Place a note on the board being viewed. When its picture is there, the note goes beside it (fanned
 * out past the picture's notes already there), or where it was dropped, and a thread ties the two.
 * @param {JournalEntryPage} note
 * @param {{point?: {x: number, y: number}}} [options]
 */
export async function placeNote(note, { point } = {}) {
  const scene = canvas.scene;
  const picture = hostOf(note);
  const pictureCard = picture && cardsShowing(scene, picture.uuid)[0];
  if ( !pictureCard ) return placeOnBoard(note, point);
  const placed = notesOf(picture).filter(n => (n !== note) && cardsShowing(scene, n.uuid).length).length;
  const card = await placeOnBoard(note, point ?? noteSlot(pictureCard, placed));
  if ( card?.id ) await canvas.board.createLink(card.id, pictureCard.id);
  return card;
}

/** Place every note of a picture that isn't on the board being viewed yet. */
export async function placeNotes(picture) {
  const scene = canvas.scene;
  const notes = notesOf(picture).filter(n => canSeePage(n) && !cardsShowing(scene, n.uuid).length);
  for ( const note of notes ) await placeNote(note);
  return notes.length;
}

/**
 * Move notes from before they were documents into their new form, once per journal (active GM, at
 * ready): a picture's notes become a note attached to it, a text document's become its last page.
 */
export async function migrateNotes() {
  if ( !game.users.activeGM?.isSelf ) return 0;
  let moved = 0;
  for ( const entry of game.journal.filter(isEvidenceJournal) ) {
    const flag = entry.flags[MODULE_ID].evidenceJournal;
    if ( (flag.version ?? 1) >= JOURNAL_VERSION ) continue;
    const updates = [];
    const notes = [];
    let sort = nextSort(entry);
    for ( const page of evidencePages(entry) ) {
      const plan = notesMigration(page.toObject());
      if ( !plan ) continue;
      updates.push({ _id: page.id, ...plan.update });
      if ( plan.note ) {
        notes.push(evidencePageData({ ...plan.note, title: t("Notes.Default"), sort }));
        sort += CONST.SORT_INTEGER_DENSITY;
      }
    }
    try {
      if ( notes.length ) await entry.createEmbeddedDocuments("JournalEntryPage", notes);
      if ( updates.length ) await entry.updateEmbeddedDocuments("JournalEntryPage", updates);
      await entry.setFlag(MODULE_ID, "evidenceJournal", { ...flag, version: JOURNAL_VERSION });
      moved += updates.length;
    } catch(err) {
      console.error(`${MODULE_ID} | migrating notes in ${entry.name}`, err);
    }
  }
  if ( moved ) console.log(`${MODULE_ID} | moved the notes of ${moved} evidence pages`);
  return moved;
}

/** The page a card shows, if any (and if this client has it). */
export function pageOfCard(card) {
  if ( !card?.page ) return null;
  const page = fromUuidSync(card.page, { strict: false });
  return isEvidencePage(page) ? page : null;
}

/**
 * The organizer (see organize-actions.mjs) of the evidence journal: folders and categories in the
 * entry's flags, items are its pages (`system.category`, `system.folder`).
 */
export function journalOrganizer(entry) {
  return {
    organizer: true,
    doc: entry,
    canEdit: () => canEditJournal(entry),
    items: () => evidencePages(entry).map(p => pageItem(p)),
    getItem: id => {
      const page = entry.pages.get(id);
      return isEvidencePage(page) ? pageItem(page) : null;
    },
    canEditItem: item => canEditPage(entry.pages.get(item.id)),
    commit: async (docUpdate, patches) => {
      if ( !foundry.utils.isEmpty(docUpdate) ) await entry.update(docUpdate);
      if ( !patches.size ) return;
      const updates = [...patches].map(([id, patch]) => {
        const u = { _id: id };
        for ( const [k, v] of Object.entries(patch) ) u[`system.${k}`] = v;
        return u;
      });
      await entry.updateEmbeddedDocuments("JournalEntryPage", updates);
    }
  };
}
