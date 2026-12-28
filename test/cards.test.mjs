import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeCard, fitSize, newCard, cardList, topSort, bottomSort, isTop, orderedCards, neighbours,
  clampToRect, cardUpdate, cardCreate, cardDelete, MIN_CARD_SIZE, A4, resizeBox, sheetHeight, isEvidence, normalizePins,
  clampGroupDelta, stackSorts, centreInRect
} from "../scripts/cards.mjs";

const card = (id, x, y, extra = {}) => ({ id, src: `${id}.png`, x, y, width: 100, height: 100, ...extra });
const board = (...cards) => Object.fromEntries(cards.map(c => [c.id, c]));

test("normalizeCard fills defaults, coerces types and takes the storage key as id", () => {
  const c = normalizeCard({ id: "wrong", x: "12", width: 5, hidden: 1, title: null }, "abc");
  assert.equal(c.id, "abc");
  assert.equal(c.x, 0, "non-numeric x falls back to 0");
  assert.equal(c.width, MIN_CARD_SIZE, "width clamps to the minimum");
  assert.equal(c.hidden, true);
  assert.equal(c.title, "");
  assert.equal(c.link, null);
});

test("fitSize keeps the aspect ratio with the long side at the target", () => {
  assert.deepEqual(fitSize(1200, 600, 300), { width: 300, height: 150 });
  assert.deepEqual(fitSize(500, 1000, 300), { width: 150, height: 300 });
  assert.deepEqual(fitSize(0, 0, 300), { width: 300, height: 225 }, "broken sizes fall back to 4:3");
});

test("newCard centres on the point and lands on top", () => {
  const cards = board(card("a", 0, 0, { sort: 4 }), card("b", 0, 0, { sort: 9 }));
  const c = newCard({ id: "n", src: "n.png", x: 1000, y: 500, naturalWidth: 800, naturalHeight: 400, cards });
  assert.equal(c.width, 300);
  assert.equal(c.height, 150);
  assert.equal(c.x, 850);
  assert.equal(c.y, 425);
  assert.equal(c.sort, 10);
});

test("sorting helpers", () => {
  const cards = board(card("a", 0, 0, { sort: 2 }), card("b", 0, 0, { sort: -1 }), card("c", 0, 0, { sort: 5 }));
  assert.deepEqual(cardList(cards).map(c => c.id), ["b", "a", "c"]);
  assert.equal(topSort(cards), 6);
  assert.equal(bottomSort(cards), -2);
  assert.equal(topSort({}), 0);
  assert.ok(isTop(cards, "c"));
  assert.ok(!isTop(cards, "a"));
});

test("cardList skips junk entries", () => {
  assert.deepEqual(cardList({ a: null, b: "x", c: card("c", 0, 0) }).map(c => c.id), ["c"]);
});

test("orderedCards reads rows top to bottom, then left to right", () => {
  const cards = board(
    card("r2-right", 900, 400), card("r1-right", 800, 10), card("r1-left", 100, 60), card("r2-left", 50, 420)
  );
  assert.deepEqual(orderedCards(cards).map(c => c.id), ["r1-left", "r1-right", "r2-left", "r2-right"]);
});

test("orderedCards can leave hidden cards out", () => {
  const cards = board(card("a", 0, 0), card("h", 200, 0, { hidden: true }), card("b", 400, 0));
  assert.deepEqual(orderedCards(cards, { includeHidden: false }).map(c => c.id), ["a", "b"]);
});

test("neighbours wraps around and handles lone or unknown cards", () => {
  const cards = board(card("a", 0, 0), card("b", 200, 0), card("c", 400, 0));
  const n = neighbours(cards, "a");
  assert.equal(n.index, 0);
  assert.equal(n.total, 3);
  assert.equal(n.prev.id, "c");
  assert.equal(n.next.id, "b");
  assert.deepEqual(neighbours(board(card("a", 0, 0)), "a"), { index: 0, total: 1, prev: null, next: null });
  assert.equal(neighbours(cards, "zzz").index, -1);
  const hidden = neighbours(board(card("a", 0, 0), card("h", 200, 0, { hidden: true })), "a", { includeHidden: false });
  assert.equal(hidden.total, 1, "a hidden card isn't a neighbour when hidden cards are excluded");
});

test("clampToRect lets cards overhang the edge by half their size", () => {
  const rect = { x: 100, y: 100, width: 1000, height: 800 };
  assert.deepEqual(clampToRect({ x: -500, y: 5000, width: 200, height: 100 }, rect), { x: 0, y: 850 });
  assert.deepEqual(clampToRect({ x: 300, y: 300, width: 200, height: 100 }, rect), { x: 300, y: 300 });
});

test("update payloads use per-field dotted keys", () => {
  assert.deepEqual(cardUpdate("abc", { id: "ignored", x: 5, title: "Knife" }), {
    "flags.dimancer_board.cards.abc.x": 5,
    "flags.dimancer_board.cards.abc.title": "Knife"
  });
  const c = normalizeCard(card("abc", 1, 2), "abc");
  assert.deepEqual(cardCreate(c), { "flags.dimancer_board.cards.abc": c });
  const DEL = Symbol("del");
  assert.deepEqual(cardDelete(["a", "b"], DEL), {
    "flags.dimancer_board.cards.a": DEL, "flags.dimancer_board.cards.b": DEL
  });
});

test("text documents are evidence cards with pages, sized as A4", () => {
  const doc = normalizeCard({ kind: "document", docPages: ["<p>a</p>", null, "<p>b</p>"], page: "JournalEntry.j.JournalEntryPage.p" }, "d");
  assert.equal(doc.kind, "document");
  assert.deepEqual(doc.docPages, ["<p>a</p>", "<p>b</p>"]);
  assert.equal(doc.page, "JournalEntry.j.JournalEntryPage.p");
  assert.ok(isEvidence(doc));
  // Only documents carry pages; stickers never link to the journal.
  assert.deepEqual(normalizeCard({ kind: "image", docPages: ["x"] }).docPages, []);
  assert.equal(normalizeCard({ kind: "note", page: "p" }).page, null);
  assert.ok(!isEvidence(normalizeCard({ kind: "sketch" })));
  const c = newCard({ id: "n", x: 0, y: 0, naturalWidth: A4.width, naturalHeight: A4.height, kind: "document" });
  assert.equal(c.height, 300);
  assert.equal(c.width, 212);
  // Reading order takes documents along with images, and leaves stickers out.
  const order = orderedCards(board(card("a", 0, 0), card("s", 200, 0, { kind: "note" }), card("d", 400, 0, { kind: "document" })), { evidenceOnly: true });
  assert.deepEqual(order.map(x => x.id), ["a", "d"]);
});

test("normalizePins clamps pins onto the paper and drops junk", () => {
  assert.deepEqual(normalizePins(null), {});
  assert.deepEqual(normalizePins({ main: { x: 0.5, y: -1 }, p: { x: 2, y: 0.25 }, bad: { x: "1" }, nil: null }),
    { main: { x: 0.5, y: 0 }, p: { x: 1, y: 0.25 } });
  assert.deepEqual(normalizeCard({}, "c").pins, {});
});

test("clampGroupDelta stops the whole group at the edge the first card reaches", () => {
  const rect = { x: 0, y: 0, width: 1000, height: 1000 };
  const group = [card("a", 100, 100), card("b", 700, 400)];
  assert.deepEqual(clampGroupDelta(group, 50, -20, rect), { dx: 50, dy: -20 }, "a move inside is untouched");
  // b's centre (750) may go to 1000: +250; a's centre (150) may go to 0: -150
  assert.deepEqual(clampGroupDelta(group, 900, -900, rect), { dx: 250, dy: -150 });
});

test("clampGroupDelta never pushes a group further than asked when a card is already outside", () => {
  const rect = { x: 0, y: 0, width: 1000, height: 1000 };
  const group = [card("a", -300, 100), card("b", 400, 400)];
  assert.deepEqual(clampGroupDelta(group, 0, 0, rect), { dx: 0, dy: 0 });
  assert.deepEqual(clampGroupDelta(group, -50, 0, rect), { dx: 0, dy: 0 }, "it can't go further out");
  assert.deepEqual(clampGroupDelta(group, 100, 0, rect), { dx: 100, dy: 0 }, "it can come back in");
});

test("stackSorts brings cards to the front or back keeping their order", () => {
  const cards = board(card("a", 0, 0, { sort: 1 }), card("b", 0, 0, { sort: 2 }), card("c", 0, 0, { sort: 3 }), card("d", 0, 0, { sort: 4 }));
  assert.deepEqual(stackSorts(cards, ["c", "a"]), { a: 5, c: 6 });
  assert.deepEqual(stackSorts(cards, ["c", "b"], "back"), { b: -1, c: 0 });
  assert.deepEqual(stackSorts(cards, ["d", "c"]), {}, "already on top, in order");
  assert.deepEqual(stackSorts(cards, ["a", "b"], "back"), {}, "already at the bottom");
  assert.deepEqual(stackSorts(cards, ["zz"]), {}, "unknown ids are ignored");
  assert.deepEqual(stackSorts(cards, ["a", "b", "c", "d"]), {}, "everything is already in place");
});

test("centreInRect checks the card's centre", () => {
  const rect = { x: 10, y: 10, width: 100, height: 100 };
  assert.equal(centreInRect({ x: 60, y: 60 }, rect), true);
  assert.equal(centreInRect({ x: 5, y: 60 }, rect), false);
  assert.equal(centreInRect({ x: 110, y: 110 }, rect), true, "the edge counts");
});

test("resizeBox keeps the top-left corner in place, turned or not", () => {
  const box = { x: 100, y: 100, width: 200, height: 300 };
  assert.deepEqual(resizeBox(box, { height: 120 }), { x: 100, y: 100, width: 200, height: 120 });
  const corner = (b, deg) => {
    const a = deg * Math.PI / 180, dx = -b.width / 2, dy = -b.height / 2;
    return [b.x - dx + (dx * Math.cos(a)) - (dy * Math.sin(a)), b.y - dy + (dx * Math.sin(a)) + (dy * Math.cos(a))];
  };
  for ( const deg of [2, -2, 30, 90] ) {
    const [a, b] = [corner(box, deg), corner(resizeBox(box, { height: 120 }, deg), deg)];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1, `${deg} degrees`);
  }
  assert.equal(Math.round(sheetHeight(210)), 297);
});
