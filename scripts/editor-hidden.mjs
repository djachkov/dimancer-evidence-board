import { t } from "./constants.mjs";
import { menuItems, showMenu } from "./menu.mjs";
import { HIDDEN_CLASS, REVEALED_CLASS, hasClass, joinRuns, seesHidden, withClass } from "./hidden-text.mjs";

/**
 * Hiding text from players in the journal editor (see scripts/hidden-text.mjs for the HTML).
 *
 * - A GM right-clicks in the text for a menu: hide the selected words or the whole paragraph(s),
 *   and on hidden text reveal it to the players, hide it again, or make it plain text. Shift+right
 *   click still opens the browser's own menu. The floating toolbar's eye button toggles hiding too.
 * - A GM sees hidden text marked (hatched while hidden, a dotted line once revealed).
 * - A player who can write in the text doesn't see the unrevealed parts, and an edit that would
 *   change them is refused, so their writing never loses or uncovers what the GM hid.
 */

const schema = () => ProseMirror.defaultSchema;

const isHiddenMark = mark => (mark.type === schema().marks.span) && hasClass(mark.attrs.classes, HIDDEN_CLASS);
const markRevealed = mark => hasClass(mark.attrs.classes, REVEALED_CLASS);
const pieceRevealed = p => (p.block ? !!p.node.attrs.revealed : markRevealed(p.mark));

/**
 * The hidden pieces the selection touches, or the cursor is in: secret blocks ({block, pos, node})
 * and runs of hidden words, one entry per text node ({from, to, mark}). A run counts as a whole,
 * so clicking into one word of it reveals all of it.
 */
export function hiddenPieces(state) {
  const { from, to, empty } = state.selection;
  const secret = schema().nodes.secret;
  const pieces = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if ( node.type === secret ) pieces.push({ block: true, pos, node });
    if ( !node.isTextblock ) return true;
    let run = [];
    const flush = () => {
      if ( !run.length ) return;
      const start = run[0].from;
      const end = run.at(-1).to;
      const touches = empty ? (start <= from) && (from <= end) : (start < to) && (from < end);
      if ( touches ) pieces.push(...run);
      run = [];
    };
    node.forEach((child, offset) => {
      const mark = child.marks.find(isHiddenMark);
      if ( !mark ) return flush();
      const at = pos + 1 + offset;
      run.push({ from: at, to: at + child.nodeSize, mark });
    });
    flush();
    return false;
  });
  return pieces;
}

/** Show (or hide again) these pieces to players. */
function setRevealed(pieces, revealed) {
  return (state, dispatch) => {
    const tr = state.tr;
    for ( const p of pieces ) {
      if ( p.block ) tr.setNodeMarkup(p.pos, null, { ...p.node.attrs, revealed });
      else {
        const attrs = { ...p.mark.attrs, classes: withClass(p.mark.attrs.classes, REVEALED_CLASS, revealed) };
        tr.removeMark(p.from, p.to, p.mark).addMark(p.from, p.to, p.mark.type.create(attrs));
      }
    }
    dispatch?.(tr);
    return true;
  };
}

/** Make these pieces plain text again: hidden words lose the mark, a block's content is unwrapped. */
function unhide(pieces) {
  return (state, dispatch) => {
    const tr = state.tr;
    for ( const p of pieces ) if ( !p.block ) tr.removeMark(p.from, p.to, p.mark);
    // Innermost (latest) blocks first, so the positions of the others still hold.
    const blocks = pieces.filter(p => p.block).sort((a, b) => b.pos - a.pos);
    for ( const p of blocks ) {
      const node = tr.doc.nodeAt(p.pos);
      if ( node ) tr.replaceWith(p.pos, p.pos + node.nodeSize, node.content);
    }
    dispatch?.(tr);
    return true;
  };
}

/** Hide the selected words. */
function hideText(state, dispatch) {
  const { from, to, empty } = state.selection;
  if ( empty ) return false;
  const span = schema().marks.span;
  dispatch?.(state.tr.addMark(from, to, span.create({ classes: HIDDEN_CLASS })));
  return true;
}

/** Hide the paragraph(s) the selection is in: wrap them in a secret block. */
export function hideBlocks(state, dispatch) {
  const s = schema();
  const { findWrapping } = ProseMirror.transform;
  const { $from, $to } = state.selection;
  const attrs = { id: `secret-${foundry.utils.randomID()}` };
  let range = $from.blockRange($to);
  let wrapping = range && findWrapping(range, s.nodes.secret, attrs);
  if ( !wrapping ) {
    // Somewhere a section can't go (a list item): hide the whole top-level block instead.
    range = $from.blockRange($to, node => node.type === s.nodes.doc);
    wrapping = range && findWrapping(range, s.nodes.secret, attrs);
  }
  if ( !wrapping ) return false;
  dispatch?.(state.tr.wrap(range, wrapping).scrollIntoView());
  return true;
}

/** Does the selection run from the start of a block to the end of one? */
function coversWholeBlocks(state) {
  const { $from, $to, empty } = state.selection;
  return !empty && ($from.parentOffset === 0) && ($to.parentOffset === $to.parent.content.size);
}

/**
 * The toolbar's eye button: plain text again when the selection is hidden; otherwise hide the
 * selected words, or the paragraphs when whole ones are selected.
 */
export function toggleHidden(state, dispatch) {
  const pieces = hiddenPieces(state);
  if ( pieces.length ) return unhide(pieces)(state, dispatch);
  if ( coversWholeBlocks(state) ) return hideBlocks(state, dispatch);
  return hideText(state, dispatch);
}

export const hiddenActive = state => hiddenPieces(state).length > 0;

/* -------------------------------------------- */
/*  GM context menu                             */
/* -------------------------------------------- */

function openMenu(view, x, y) {
  const { state } = view;
  const pieces = hiddenPieces(state);
  const inBlock = pieces.some(p => p.block);
  const range = state.selection.$from.blockRange(state.selection.$to);
  const multi = !!range && ((range.endIndex - range.startIndex) > 1);
  const commands = {
    reveal: setRevealed(pieces, true),
    rehide: setRevealed(pieces, false),
    unhide: unhide(pieces),
    hideText,
    hideBlock: hideBlocks
  };
  const items = [{ heading: t("Hidden.Menu") }];
  if ( pieces.some(p => !pieceRevealed(p)) ) items.push({ action: "reveal", icon: "fa-eye", label: t("Hidden.Reveal") });
  if ( pieces.some(pieceRevealed) ) items.push({ action: "rehide", icon: "fa-eye-slash", label: t("Hidden.HideAgain") });
  if ( pieces.length ) items.push({ action: "unhide", icon: "fa-eraser", label: t("Hidden.Unhide") });
  if ( !inBlock ) {
    if ( pieces.length ) items.push({ separator: true });
    if ( !state.selection.empty ) items.push({ action: "hideText", icon: "fa-eye-slash", label: t("Hidden.HideText") });
    items.push({ action: "hideBlock", icon: "fa-paragraph", label: t(multi ? "Hidden.HideParagraphs" : "Hidden.HideParagraph") });
  }
  items.push({ separator: true }, { heading: t("Hidden.BrowserMenu") });
  const menu = showMenu(x, y, menuItems(items), action => {
    commands[action]?.(view.state, view.dispatch);
    view.focus();
  });
  // Keep the text focused (and the selection showing) while the menu is used.
  menu.addEventListener("mousedown", ev => ev.preventDefault());
}

/**
 * A right-button press inside the selection keeps it (ProseMirror would collapse it to the click),
 * so the menu can hide what's selected.
 */
function onMouseDown(view, event) {
  if ( (event.button !== 2) || event.shiftKey || !seesHidden() || view.state.selection.empty ) return false;
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const { from, to } = view.state.selection;
  if ( !at || (at.pos < from) || (at.pos > to) ) return false;
  event.preventDefault();
  return true;
}

/** Right-click opens the GM's menu; a right-click outside the selection first moves the cursor there. */
function onContextMenu(view, event) {
  if ( !seesHidden() || event.shiftKey || !view.editable ) return false;
  event.preventDefault();
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const { from, to, empty } = view.state.selection;
  if ( at && (empty || (at.pos < from) || (at.pos > to)) ) {
    const $pos = view.state.doc.resolve(at.pos);
    view.dispatch(view.state.tr.setSelection(ProseMirror.TextSelection.near($pos)));
  }
  view.focus();
  openMenu(view, event.clientX, event.clientY);
  return true;
}

/* -------------------------------------------- */
/*  The plugin                                  */
/* -------------------------------------------- */

/** What a player mustn't change: the unrevealed blocks and words, in order. */
function hiddenSignature(doc) {
  const secret = schema().nodes.secret;
  const entries = [];
  doc.descendants(node => {
    if ( node.type === secret ) {
      if ( node.attrs.revealed ) return true;
      entries.push(["block", JSON.stringify(node.toJSON())]);
      return false;
    }
    if ( !node.isText ) return true;
    const mark = node.marks.find(isHiddenMark);
    if ( mark && !markRevealed(mark) ) entries.push([JSON.stringify(node.marks.map(m => m.toJSON())), node.text]);
    return false;
  });
  return joinRuns(entries);
}

let lastWarning = 0;
function warnLocked() {
  if ( Date.now() - lastWarning < 4000 ) return;
  lastWarning = Date.now();
  ui.notifications.warn(t("Hidden.Locked"));
}

/**
 * The hiding plugin for one editor: the GM's menu, or a player's guard. It also marks the editor
 * (mb-gm-view / mb-player-view) so CSS shows the GM the hidden text and hides it from a player.
 */
export function hiddenPlugin() {
  const gm = seesHidden();
  const signatures = new WeakMap();
  const signature = doc => {
    if ( !signatures.has(doc) ) signatures.set(doc, hiddenSignature(doc));
    return signatures.get(doc);
  };
  return new ProseMirror.Plugin({
    view: view => {
      view.dom.classList.add(gm ? "mb-gm-view" : "mb-player-view");
      if ( gm ) {
        view.dom.style.setProperty("--mb-hidden-label", JSON.stringify(t("Hidden.LabelHidden")));
        view.dom.style.setProperty("--mb-revealed-label", JSON.stringify(t("Hidden.LabelRevealed")));
      }
      return {};
    },
    filterTransaction(tr, state) {
      if ( gm || !tr.docChanged ) return true;
      if ( signature(tr.doc) === signature(state.doc) ) return true;
      warnLocked();
      return false;
    },
    props: {
      handleDOMEvents: { mousedown: onMouseDown, contextmenu: onContextMenu },
      // A player typing next to hidden words writes plain text, not more hidden text.
      handleTextInput(view, from, to, text) {
        if ( gm ) return false;
        const marks = view.state.storedMarks ?? view.state.doc.resolve(from).marks();
        const hidden = marks.filter(isHiddenMark);
        if ( !hidden.length ) return false;
        const tr = view.state.tr.insertText(text, from, to);
        for ( const mark of hidden ) tr.removeMark(from, from + text.length, mark);
        view.dispatch(tr);
        return true;
      }
    }
  });
}
