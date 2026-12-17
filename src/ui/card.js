// card.js: The inspector as a floating card: next to the selected building (or graph node), kept inside the view, and
// a bottom sheet on narrow screens. It scrolls inside itself and closes with ×, Escape or a click on empty map.

import { app } from './state.js';
import { bindInspector, inspectorHtml } from './inspector.js';
import { selectNode } from './selection.js';
import { focusTab, focusedTabKey } from './tabs.js';

// screens this narrow show the card as a bottom sheet
const SHEET_QUERY = '(max-width: 720px)';
// space between the card and what it points at, and the edges of the view
const GAP = 12;
const EDGE = 8;

const card = {
  element: null,
  body: null,
  anchorOf: null,
  boundsOf: null,
  afterAction: null,
  lastHtml: '',
  shownId: null,
};

/**
 * Sets up the card.
 *
 * @param {object} options - what the card needs from the page
 * @param {HTMLElement} options.element - the card
 * @param {function(object): object|null} options.anchorOf - the selected node's rectangle on the screen (client pixels)
 * @param {function(): DOMRect} options.boundsOf - the rectangle the card must stay inside (the active view)
 * @param {function(): void} options.afterAction - called after a debug button in the card runs its action
 * @returns {void}
 */
export function initCard(options) {
  card.element = options.element;
  card.body = card.element.querySelector('.card-body');
  card.anchorOf = options.anchorOf;
  card.boundsOf = options.boundsOf;
  card.afterAction = options.afterAction;
  card.element.querySelector('.card-close').addEventListener('click', function () {
    selectNode(null);
  });
}

/**
 * Whether the card shows as a bottom sheet (narrow screens).
 *
 * @returns {boolean} true on narrow screens
 */
export function isBottomSheet() {
  return window.matchMedia(SHEET_QUERY).matches;
}

/**
 * Whether the card is open.
 *
 * @returns {boolean} true if open
 */
export function isCardOpen() {
  return !card.element.hidden;
}

/**
 * Opens the card on the selection (or closes it with nothing selected), drawing its view and placing it.
 *
 * @param {{focus?: boolean}} [options] - focus: move keyboard focus into the card (when opened from the keyboard)
 * @returns {void}
 */
export function showCard(options) {
  const node = app.selected;
  if (!node) {
    card.element.hidden = true;
    card.shownId = null;
    card.lastHtml = '';
    return;
  }
  card.element.hidden = false;
  card.element.setAttribute('aria-label', node.name || 'Inspector');
  if (card.shownId !== node.id) {
    card.shownId = node.id;
    card.lastHtml = '';
    refreshCard();
    card.body.scrollTop = 0;
  } else {
    refreshCard();
  }
  positionCard();
  if (options && options.focus) {
    card.body.focus({ preventScroll: true });
  }
}

/**
 * Draws the selection's view again if anything in it changed (scroll, the chosen tab, a focused tab and open sections
 * survive).
 *
 * @returns {boolean} true if it changed
 */
export function refreshCard() {
  const node = app.selected;
  if (!node || card.element.hidden) {
    return false;
  }
  const html = inspectorHtml(node);
  if (html === card.lastHtml) {
    return false;
  }
  // a redraw replaces the tab that had keyboard focus, so focus goes back to the new one
  const focusedTab = focusedTabKey(card.body);
  card.lastHtml = html;
  card.body.innerHTML = html;
  bindInspector(card.body, redrawCard, card.afterAction);
  if (focusedTab) {
    focusTab(card.body, focusedTab);
  }
  return true;
}

/**
 * Draws the view again from scratch (after a toggle or a debug button).
 *
 * @returns {void}
 */
function redrawCard() {
  card.lastHtml = '';
  refreshCard();
  positionCard();
}

/**
 * Places the card next to what it describes: to its right if there's room, else its left, top-aligned with it, and
 * always inside the view. A bottom sheet is placed by the stylesheet.
 *
 * @returns {void}
 */
export function positionCard() {
  const element = card.element;
  if (element.hidden) {
    return;
  }
  if (isBottomSheet()) {
    element.style.left = '';
    element.style.top = '';
    element.style.maxHeight = '';
    return;
  }
  const bounds = card.boundsOf();
  element.style.maxHeight = Math.max(200, bounds.height - EDGE * 2) + 'px';
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const anchor = card.anchorOf(app.selected);
  let left = bounds.right - width - EDGE;
  let top = bounds.top + EDGE;
  if (anchor) {
    left = anchor.right + GAP;
    if (left + width > bounds.right - EDGE) {
      left = anchor.left - GAP - width;
    }
    if (left < bounds.left + EDGE) {
      left = bounds.right - width - EDGE;
    }
    top = anchor.top;
  }
  top = Math.min(Math.max(top, bounds.top + EDGE), bounds.bottom - height - EDGE);
  left = Math.max(left, bounds.left + EDGE);
  element.style.left = Math.round(left) + 'px';
  element.style.top = Math.round(top) + 'px';
}
