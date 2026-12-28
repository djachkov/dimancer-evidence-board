import { clampPercent, imagePercent, withImagePercent } from "./image-size.mjs";

/**
 * Pictures in the journal's text editor, resized by dragging one of their bottom corners. A
 * double-click on a corner puts back the picture's own size.
 */

const t = key => game.i18n.localize(`DIMANCER_BOARD.Editor.${key}`);

/** How a picture is drawn in the editor: the image in a box of its size, with the two handles. */
class ImageView {
  constructor(node, view, getPos) {
    this.view = view;
    this.getPos = getPos;
    this.dom = document.createElement("span");
    this.dom.className = "mb-image";
    this.handles = ["left", "right"].map(side => {
      const handle = document.createElement("span");
      handle.className = `mb-image-handle ${side}`;
      handle.dataset.tooltip = t("ImageResize");
      // The press belongs to the handle: it neither moves the picture nor the cursor.
      handle.addEventListener("mousedown", ev => ev.preventDefault());
      handle.addEventListener("pointerdown", ev => this.#onDown(ev, side));
      return handle;
    });
    this.label = document.createElement("span");
    this.label.className = "mb-image-size";
    this.#draw(node);
  }

  #draw(node) {
    this.node = node;
    const { dom: img } = ProseMirror.DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
    const { width, height, alignment, _preserve } = node.attrs;
    const percent = imagePercent(_preserve?.style);
    // The box takes the picture's size and place on the page; the picture fills it.
    this.dom.style.width = percent ? `${percent}%` : (width ? `${width}px` : "");
    this.dom.style.float = ["left", "right"].includes(alignment) ? alignment : "";
    this.dom.classList.toggle("is-centered", alignment === "center");
    img.style.float = "none";
    if ( percent || width ) {
      img.style.width = "100%";
      if ( percent || !height ) img.style.height = "auto";
    }
    img.draggable = false;
    this.dom.replaceChildren(img, ...this.handles, this.label);
  }

  update(node) {
    if ( node.type !== this.node.type ) return false;
    if ( !this.dragging ) this.#draw(node);
    else this.node = node;
    return true;
  }

  /** When a corner was last pressed without dragging it. */
  pressed = -Infinity;

  selectNode() {
    this.dom.classList.add("ProseMirror-selectednode");
  }

  deselectNode() {
    this.dom.classList.remove("ProseMirror-selectednode");
  }

  stopEvent(event) {
    return this.handles.includes(event.target);
  }

  ignoreMutation() {
    return true;
  }

  #onDown(event, side) {
    if ( (event.button !== 0) || !this.view.editable ) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const page = this.dom.parentElement;
    const css = getComputedStyle(page);
    const full = page.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    // The sheet may be drawn scaled, so pointer pixels are turned into the page's own.
    const scale = (page.getBoundingClientRect().width / page.offsetWidth) || 1;
    const start = this.dom.offsetWidth;
    if ( !(full > 0) ) return;
    // A centred picture grows on both sides.
    const pull = ((side === "left") ? -1 : 1) * (this.node.attrs.alignment === "center" ? 2 : 1);
    let percent = null;
    this.view.focus();
    this.dragging = true;
    this.dom.classList.add("is-resizing");
    handle.setPointerCapture(event.pointerId);
    const onMove = ev => {
      const dx = (ev.clientX - event.clientX) / scale;
      if ( (percent === null) && (Math.abs(dx) < 2) ) return;
      percent = clampPercent((start + (dx * pull)) / full * 100);
      const img = this.dom.querySelector("img");
      this.dom.style.width = `${percent}%`;
      img.style.width = "100%";
      img.style.height = "auto";
      this.label.textContent = `${percent}%`;
    };
    const onEnd = ev => {
      handle.removeEventListener("pointermove", onMove);
      for ( const type of ["pointerup", "pointercancel"] ) handle.removeEventListener(type, onEnd);
      this.dragging = false;
      this.dom.classList.remove("is-resizing");
      this.label.textContent = "";
      if ( ev.type !== "pointerup" ) return this.#draw(this.node);
      if ( percent !== null ) return this.#save(percent);
      // A press that didn't drag; the second in a row puts back the picture's own size. (Not a
      // "dblclick" event: the browser drops it when the picture is redrawn between the two.)
      const again = (ev.timeStamp - this.pressed) < 500;
      this.pressed = again ? -Infinity : ev.timeStamp;
      if ( again ) this.#save(null);
    };
    handle.addEventListener("pointermove", onMove);
    for ( const type of ["pointerup", "pointercancel"] ) handle.addEventListener(type, onEnd);
  }

  /** Set the picture's width (null: its own size), as one step to undo. */
  #save(percent) {
    const pos = this.getPos();
    if ( !this.view.editable || (pos === undefined) ) return;
    const { style: old, ...rest } = this.node.attrs._preserve ?? {};
    const style = withImagePercent(old, percent);
    const { tr } = this.view.state;
    tr.setNodeMarkup(pos, null, { ...this.node.attrs, width: "", height: "", _preserve: style ? { ...rest, style } : rest });
    tr.setSelection(ProseMirror.state.NodeSelection.create(tr.doc, pos));
    this.view.dispatch(tr);
  }
}

export function imagePlugin() {
  return new ProseMirror.Plugin({
    props: { nodeViews: { image: (node, view, getPos) => new ImageView(node, view, getPos) } }
  });
}
