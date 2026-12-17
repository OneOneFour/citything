// tabs.js: The inspector card's section tabs (Overview, Production, Money, ...). A card is a header (its name and one
// line under it, always shown), a row of tabs and the chosen tab's panel; only the chosen tab is drawn. The chosen tab
// is remembered per kind of card in app.inspectorTabs, so it survives the card's redraws (several a second) and the
// next business, household or home opens on the same tab.

import { app } from './state.js';

/**
 * The key of the tab showing on a kind of card: the one last chosen for that kind, or else the first.
 *
 * @param {string} cardKind - 'business', 'household' or 'home'
 * @param {Array<{key: string}>} tabs - the card's tabs, in order
 * @returns {string} the chosen tab's key
 */
export function chosenTabKey(cardKind, tabs) {
  const remembered = app.inspectorTabs[cardKind];
  for (const tab of tabs) {
    if (tab.key === remembered) {
      return remembered;
    }
  }
  return tabs[0].key;
}

/**
 * A card split into tabs: its header, the row of tabs and the chosen tab's panel. Only the chosen tab is drawn.
 *
 * @param {string} cardKind - 'business', 'household' or 'home': the chosen tab is remembered per kind
 * @param {string} header - the HTML above the tabs (the card's name and subtitle)
 * @param {Array<{key: string, label: string, render: function(): string}>} tabs - each tab's key, its label and a
 *   function drawing its panel
 * @returns {string} the HTML
 */
export function tabbedCard(cardKind, header, tabs) {
  const chosen = chosenTabKey(cardKind, tabs);
  const buttons = tabs.map(function (tab) {
    const selected = tab.key === chosen;
    let tabIndex = '-1';
    if (selected) {
      tabIndex = '0';
    }
    return `<button role="tab" id="card-tab-${tab.key}" data-tab="${tab.key}" data-card-kind="${cardKind}" aria-selected="${selected}" aria-controls="card-panel" tabindex="${tabIndex}">${tab.label}</button>`;
  }).join('');
  const chosenTab = tabs.find(tab => tab.key === chosen);
  return `${header}<span class="card-tabs-anchor"></span><div class="card-tabs" role="tablist" aria-label="Sections">${buttons}</div>`
    + `<div class="card-panel" id="card-panel" role="tabpanel" aria-labelledby="card-tab-${chosen}" data-panel="${chosen}">${chosenTab.render()}</div>`;
}

/**
 * How far down the card's scrolling content an element sits, in pixels (whatever the card is scrolled to).
 *
 * @param {HTMLElement} container - the card's scrolling body
 * @param {HTMLElement} element - an element inside it
 * @returns {number} the distance from the top of the content
 */
function offsetWithin(container, element) {
  const containerTop = container.getBoundingClientRect().top;
  const elementTop = element.getBoundingClientRect().top;
  return elementTop - containerTop + container.scrollTop;
}

/**
 * Shows a tab: remembers it for its kind of card and draws the card again. If the card was scrolled past its header
 * (the tabs stuck to its top), the new tab starts at the top, just under the tabs; otherwise the scroll stays put.
 *
 * @param {HTMLElement} container - the card's scrolling body
 * @param {string} cardKind - 'business', 'household' or 'home'
 * @param {string} key - the tab's key
 * @param {function(): void} redraw - draws the card again
 * @returns {void}
 */
function chooseTab(container, cardKind, key, redraw) {
  const anchor = container.querySelector('.card-tabs-anchor');
  let tabsTop = 0;
  if (anchor) {
    tabsTop = offsetWithin(container, anchor);
  }
  const scrolledPastHeader = container.scrollTop > tabsTop;
  app.inspectorTabs[cardKind] = key;
  redraw();
  if (scrolledPastHeader) {
    container.scrollTop = tabsTop;
  }
  focusTab(container, key);
}

/**
 * Wires up a freshly drawn card's tabs: a click chooses a tab; the left and right arrow keys move to the previous or
 * next tab (wrapping round), Home and End to the first and last.
 *
 * @param {HTMLElement} container - the card's scrolling body
 * @param {function(): void} redraw - draws the card again
 * @returns {void}
 */
export function bindTabs(container, redraw) {
  const tabs = [...container.querySelectorAll('.card-tabs [role="tab"]')];
  for (const tab of tabs) {
    tab.addEventListener('click', function () {
      chooseTab(container, tab.dataset.cardKind, tab.dataset.tab, redraw);
    });
    tab.addEventListener('keydown', function (event) {
      const index = tabs.indexOf(tab);
      let next = null;
      if (event.key === 'ArrowRight') {
        next = tabs[(index + 1) % tabs.length];
      } else if (event.key === 'ArrowLeft') {
        next = tabs[(index - 1 + tabs.length) % tabs.length];
      } else if (event.key === 'Home') {
        next = tabs[0];
      } else if (event.key === 'End') {
        next = tabs[tabs.length - 1];
      }
      if (!next) {
        return;
      }
      event.preventDefault();
      chooseTab(container, next.dataset.cardKind, next.dataset.tab, redraw);
    });
  }
}

/**
 * The key of the card's tab that has keyboard focus, if one has, so the focus can be put back after a redraw.
 *
 * @param {HTMLElement} container - the card's scrolling body
 * @returns {string|null} the focused tab's key, or null
 */
export function focusedTabKey(container) {
  const focused = document.activeElement;
  if (!focused || !container.contains(focused) || !focused.dataset || !focused.dataset.tab) {
    return null;
  }
  return focused.dataset.tab;
}

/**
 * Puts keyboard focus on one of the card's tabs (after a redraw replaced the one that had it), without scrolling.
 *
 * @param {HTMLElement} container - the card's scrolling body
 * @param {string} key - the tab's key
 * @returns {void}
 */
export function focusTab(container, key) {
  const tab = container.querySelector(`.card-tabs [data-tab="${key}"]`);
  if (tab) {
    tab.focus({ preventScroll: true });
  }
}
