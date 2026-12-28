import { isBoard } from "./permissions.mjs";

/**
 * Drag with the middle mouse button to move the view of a board, wherever the drag starts. Core
 * pans with the right button, which on a full board mostly lands on a card and opens its menu.
 * Core ignores the middle button on the canvas, so nothing is taken away from it.
 */
export function registerMiddlePan() {
  let drag = null;   // {id, x, y} while the button is held
  const stop = () => {
    if ( !drag ) return;
    drag = null;
    document.body.classList.remove("dimancer-board-panning");
  };

  document.addEventListener("pointerdown", ev => {
    if ( (ev.button !== 1) || !canvas?.ready || (ev.target !== canvas.app?.view) || !isBoard(canvas.scene) ) return;
    ev.preventDefault();
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    document.body.classList.add("dimancer-board-panning");
  }, { capture: true });

  // The browser's own middle-button autoscroll starts from mousedown.
  document.addEventListener("mousedown", ev => {
    if ( drag && (ev.button === 1) ) ev.preventDefault();
  }, { capture: true });

  window.addEventListener("pointermove", ev => {
    // Core sends a made-up pointermove, without buttons, whenever the view pans: not a release.
    if ( !drag || !ev.isTrusted || (ev.pointerId !== drag.id) ) return;
    // Released where we couldn't see it (outside the window), or the scene changed meanwhile.
    if ( !(ev.buttons & 4) || !canvas.ready ) return stop();
    ev.stopPropagation();
    const { pivot, scale } = canvas.stage;
    canvas.pan({ x: pivot.x - ((ev.clientX - drag.x) / scale.x), y: pivot.y - ((ev.clientY - drag.y) / scale.y) });
    drag.x = ev.clientX;
    drag.y = ev.clientY;
  }, { capture: true });

  window.addEventListener("pointerup", ev => {
    if ( drag && !(ev.buttons & 4) ) stop();
  }, { capture: true });
  window.addEventListener("pointercancel", stop, { capture: true });
  window.addEventListener("blur", stop);
}
