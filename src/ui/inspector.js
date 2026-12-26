// inspector.js: The inspector's views, as HTML: a business (its money, then one block per production line, and who is
// inside now), a household (its people and their stops today), a person (where they are going and why, their stops
// today and their wants), a home, a transformer (stage 3c) and the outside world. Every view has the same shape: name →
// one subtitle line → tabs (tabs.js), the first an Overview of key numbers → one status sentence → recent decisions,
// the others the details. A view with only one natural section (a closed business, a transformer, the outside world)
// has no tabs. The floating card (card.js) shows them.
//
// There is one kind of day, the street clock's, and every amount is per day. The economy takes stock four times a day
// (a check-in: a "round" in the code), so the views show averages a day (the ...EMA figures), yesterday's totals (a
// line's lastRound, a node's yIn and yOut) and what is on sale or in stock now; a figure for one check-in only is
// labelled with its hours. Waits counted in check-ins are shown in hours and days. Where people are comes from the
// street day (street-view.js), at the moment the map is drawing.

import {
  BUSINESS_TYPES, GOODS, HOMES, HOME_TYPES, NEED_BY_KEY, ROLES, SETTINGS, SHOP_GOODS, WORLD, actions, affordableWage,
  amountInWords, basicLevel, buildingUpkeep, checkInOfDay, checkInsIn, checkInsPerDay, commuteMinutes,
  countsInWords, dayOfRound, educationLabel, moneyToDrawOn, runningCostPerDay,
  expectedSales, exportPrice, freeHomes, hasWork, homeAmounts, homeCostARound, householdWages, households,
  isExporter, isStorable, isUtilityGood, leaveChance, linesMaking, listByQuality, livingCost, maxOutputOf, maxWorkersOf,
  sellsByOpeningHours,
  membersOf, outOfWorkCount, productOf, qualityIndex, recipeOf, repairCost, residentOf, residentsOf, staffOf,
  staffSpeed, storageCap, tripMinutes, unitName, unitOf, unitRent, unitsOnSale, vacancies, wealth, isMaterial,
  isUtility, lateToday, materialOf, staffWork, stopsToday, buildingValue, isCutOff, propertyTaxPerDay, taxRate,
  causeText, gridKeyOf, gridName, gridReport, minuteOfDay, placePrice, plantPerHour, transformerCapacity, isRoadOut,
  claimRules,
  isTownOwned, publicUtilityDay, setTownPrice, setTownPriceMode, townPrice, townPriceMode,
  CAUSES, lineLimit, scarcestInput,
  flowMinutes, flowsPerCheckIn, lastFlows, drivePreferenceOf, freeFlowMinutes, engineOf,
} from '../engine/index.js';
import { app } from './state.js';
import {
  checkInsText, daysText, face, facts, flowStepText, goodBadge, goodIcon, goodIconWithMark, goodName, homeKindsText, hourText,
  hoursPerCheckIn, hoursText, link, minutesText, money, nameOf, needBar, percentPrecise, percentText, plural, priceText,
  qualityChip, qualityName, shareColor, shortNumber, signedMoney, staffCountText, statusLine, tiles, unitsOf, whenText,
} from './format.js';
import { isVisible } from './relations.js';
import { selectById } from './selection.js';
import { bindTabs, tabbedCard } from './tabs.js';
import { sparklineSvg } from './sparkline.js';
import { builtText } from './construction.js';
import { clockText, doingText, insidePlaceNow, placeName, positionOfPerson, stayText } from './street-view.js';
import {
  CAUSE_ICONS, causeList, causePlace, causesNow, householdCausesNow, otherCauses, severityTone, statusPill,
} from './status-view.js';
import { recipeStrip } from './recipe-strip.js';
import { showPlace } from './map.js';
import {
  carOfPosition, loadWords, loadsOnTruck, minutesOnTheWay, streetMinutesOf, vehicleFacts,
} from './traffic-view.js';
import { describeWalker } from '../engine/traffic/view.js';
import {
  amountText, amountWords, buildingGridLine, displayPerUnit, flowRate, hourlyRate, rateText, shortAmount,
  transformerUseLine, unitPriceText,
} from './grid-report.js';

// a worker is "new" for this many days after starting
const NEW_FOR_DAYS = 1;

// whether the "Earlier" decisions are open, kept across redraws
let earlierOpen = false;

// ----- Shared pieces ---------------------------------------------------------------------------------------------------

/**
 * When the page saw a building go up, as a line under its card's subtitle ('' for one standing from the start).
 *
 * @param {Business|Home} building - a business or home building
 * @returns {string} the HTML
 */
function builtLine(building) {
  const text = builtText(building);
  if (!text) {
    return '';
  }
  return `<p class="sub built">🚧 ${text}</p>`;
}

/**
 * A building's value and the property tax its owner pays on it a day, to the town.
 *
 * @param {Business|Home} building - a business or home building
 * @returns {string} the sentence
 */
function propertyTaxText(building) {
  const town = app.town;
  const rate = taxRate(town);
  return `Worth ${money(buildingValue(building))}; property tax ${priceText(propertyTaxPerDay(town, building))} a day (${percentPrecise(rate)} of its value), paid by its owner to the town`;
}

/**
 * A node's recent decisions as a list. A run of price changes for the same unit folds into one line; older decisions
 * sit behind "Earlier" (kept open across redraws).
 *
 * @param {object} node - any node with a decision log
 * @param {number} [show=3] - how many rows to show before "Earlier"
 * @returns {string} the HTML, or '' with no decisions
 */
function decisionList(node, show = 3) {
  const decisions = node.decisions || [];
  if (!decisions.length) {
    return '';
  }
  const rows = [];
  for (const decision of decisions) {
    const priceChange = decision.text.match(/price to \$([\d.]+) a (\w+)/);
    const previous = rows[rows.length - 1];
    if (priceChange && previous && previous.price && previous.unit === priceChange[2]) {
      previous.from = priceChange[1];
      previous.first = decision.round;
      previous.count++;
      continue;
    }
    if (priceChange) {
      rows.push({ round: decision.round, first: decision.round, price: priceChange[1], unit: priceChange[2], from: null, count: 1, text: decision.text });
    } else {
      rows.push({ round: decision.round, first: decision.round, text: decision.text });
    }
  }
  /**
   * One row of the list.
   *
   * @param {object} row - a decision, or a folded run of price changes
   * @returns {string} the HTML
   */
  function item(row) {
    let when = `${whenText(row.first)} – ${whenText(row.round)}`;
    if (row.first === row.round) {
      when = whenText(row.round);
    }
    let text = row.text.replace(/: (charging|raising|lowering)[^:]*cost plus (its )?markup$/i, '');
    if (row.price && row.count > 1) {
      text = `Price $${row.from} → $${row.price} a ${row.unit} (${row.count} changes)`;
    }
    return `<li><span class="d">${when}</span> ${text}</li>`;
  }
  const top = rows.slice(0, show);
  const rest = rows.slice(show);
  let earlier = '';
  if (rest.length) {
    let openAttribute = '';
    if (earlierOpen) {
      openAttribute = ' open';
    }
    earlier = `<details class="earlier"${openAttribute}><summary>Earlier</summary><ul class="dec">${rest.map(item).join('')}</ul></details>`;
  }
  return `<ul class="dec">${top.map(item).join('')}</ul>` + earlier;
}

/**
 * A node's payments yesterday (its last whole day), from its day's totals (node.yIn and node.yOut, kept by the ledger):
 * money in and out by category and other party. A business's lines' payments are its own.
 *
 * @param {object} node - any node with a ledger
 * @returns {{moneyIn: Array<object>, moneyOut: Array<object>}|null} each payment as {category, other, amount}, or null
 *   before the node has a whole day of figures
 */
function yesterdayPayments(node) {
  if (!node.yIn || !node.yOut) {
    return null;
  }
  const own = new Set([node.id]);
  for (const line of node.lines || []) {
    own.add(line.id);
  }
  /**
   * A day's totals as a list, leaving out payments between the node and its own lines.
   *
   * @param {Object<string, number>} totals - $ by 'category|other'
   * @returns {Array<{category: string, other: string, amount: number}>} the payments, biggest first
   */
  function listOf(totals) {
    const list = [];
    for (const key in totals) {
      const split = key.lastIndexOf('|');
      const category = key.slice(0, split);
      const other = key.slice(split + 1);
      if (own.has(other)) {
        continue;
      }
      list.push({ category, other, amount: totals[key] });
    }
    list.sort((a, b) => b.amount - a.amount);
    return list;
  }
  return { moneyIn: listOf(node.yIn), moneyOut: listOf(node.yOut) };
}

/**
 * A payment's other party, as a link (a line's id links to its business), or the outside world.
 *
 * @param {string} id - the other party's id
 * @returns {string} the HTML
 */
function partyLink(id) {
  const node = app.town.byId[id];
  if (!node) {
    return id;
  }
  if (node.business) {
    return link(node.business.id);
  }
  return link(id);
}

/**
 * Payments merged into one row per category: the other party named when there are at most two, otherwise counted
 * ("16 households"), biggest category first.
 *
 * @param {Array<{category: string, other: string, amount: number}>} payments - payments by category and other party
 * @returns {Array<{category: string, parties: string, amount: number}>} one row per category
 */
function groupByCategory(payments) {
  const byCategory = new Map();
  for (const payment of payments) {
    if (payment.amount < 0.005) {
      continue;
    }
    if (!byCategory.has(payment.category)) {
      byCategory.set(payment.category, { category: payment.category, others: [], amount: 0 });
    }
    const group = byCategory.get(payment.category);
    group.others.push(payment.other);
    group.amount += payment.amount;
  }
  const groups = [];
  for (const group of byCategory.values()) {
    let parties = group.others.map(partyLink).join(', ');
    if (group.others.length > 2) {
      const kinds = new Set(group.others.map(id => (app.town.byId[id] || {}).kind));
      let word = 'parties';
      if (kinds.size === 1 && kinds.has('household')) {
        word = 'households';
      } else if (kinds.size === 1 && kinds.has('firm')) {
        word = 'businesses';
      }
      parties = `${group.others.length} ${word}`;
    }
    groups.push({ category: group.category, parties, amount: group.amount });
  }
  groups.sort((a, b) => b.amount - a.amount);
  return groups;
}

/**
 * A ledger of a node's yesterday: its payments in and out, one row per category, and the net.
 *
 * @param {object} node - any node with a ledger
 * @returns {string} the HTML
 */
function dayLedger(node) {
  const payments = yesterdayPayments(node);
  if (!payments) {
    return `<p class="facts">${NO_WHOLE_DAY}</p>`;
  }
  const rows = [];
  for (const group of groupByCategory(payments.moneyIn)) {
    rows.push(`<tr><td>${group.category}</td><td>${group.parties}</td><td class="num"><span style="color:var(--good)">+${money(group.amount)}</span></td></tr>`);
  }
  for (const group of groupByCategory(payments.moneyOut)) {
    rows.push(`<tr><td>${group.category}</td><td>${group.parties}</td><td class="num">−${money(group.amount)}</td></tr>`);
  }
  let net = 0;
  for (const payment of payments.moneyIn) {
    net += payment.amount;
  }
  for (const payment of payments.moneyOut) {
    net -= payment.amount;
  }
  if (!rows.length) {
    return '<p class="facts">No payments yesterday.</p>';
  }
  return `<table class="ledger">${rows.join('')}<tr class="net"><td>net</td><td></td><td class="num">${signedMoney(net)}</td></tr></table>`;
}

/**
 * Whether a seller keeps selling out: customers want more than a share of its capacity beyond what it can supply.
 *
 * @param {object} seller - a production line or home
 * @returns {boolean} true if sold out
 */
function isSoldOut(seller) {
  return seller.unmetEMA > SETTINGS.pricing.soldOutAbove * Math.max(1, seller.capEMA || 0);
}

/**
 * The name of the role a production line hires, in lower case for a sentence: 'barista', 'shop assistant'.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the role's name
 */
export function roleName(line) {
  return ROLES[line.profile.role].label.toLowerCase();
}

/**
 * The role a production line hires, as a heading: plural, with its field of work and the education it needs.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the heading, as HTML
 */
function roleTitle(line) {
  const role = ROLES[line.profile.role];
  return `${plural(role.label)} <small class="muted">· ${role.type} · ${educationLabel(role.education)}</small>`;
}

/**
 * A ring gauge: a full ring is 100%.
 *
 * @param {number} value - the share shown, 1 = 100%
 * @param {string} label - the word under the number
 * @param {string} title - the tooltip
 * @param {string} color - the ring's colour
 * @returns {string} the HTML
 */
function ringGauge(value, label, title, color) {
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, value));
  return `<div class="gauge" title="${title}"><svg viewBox="0 0 54 54" aria-hidden="true"><circle cx="27" cy="27" r="${radius}" fill="none" stroke="var(--line)" stroke-width="5"/><circle cx="27" cy="27" r="${radius}" fill="none" stroke="${color}" stroke-width="5" stroke-dasharray="${filled * circumference} ${circumference}" transform="rotate(-90 27 27)" stroke-linecap="round"/></svg><b>${percentText(value)}</b><small>${label}</small></div>`;
}

// what a card says where yesterday's figures would go, before the town's first midnight
const NO_WHOLE_DAY = 'No whole day yet: yesterday’s figures appear after midnight.';

/**
 * The hours of a check-in, as times: "06:00–12:00" (midnight at the end is "24:00").
 *
 * @param {number} round - the check-in's number
 * @returns {string} the text
 */
function checkInHours(round) {
  const start = checkInOfDay(round) * hoursPerCheckIn();
  return `${hourText(start)}–${hourText(start + hoursPerCheckIn())}`;
}

/**
 * Whether a node has had its review in the check-in now running (the queue has passed it).
 *
 * @param {object} node - a business, home or household
 * @returns {boolean} true once reviewed in this check-in
 */
function reviewedThisCheckIn(node) {
  const queue = app.town.queue;
  if (!queue) {
    return false;
  }
  const index = queue.ids.indexOf(node.id);
  return index >= 0 && index < queue.next;
}

/**
 * What a store holds of a good, quality by quality, as text: "40 Standard · 12 Good".
 *
 * @param {Object<string, number>} store - an inventory (output or input stock)
 * @param {string} good - the good
 * @returns {string} the text ('none' if it holds none)
 */
function heldText(store, good) {
  const parts = listByQuality(store, good).filter(part => part.units > 0.005).map(function (part) {
    let label = '';
    if (part.quality) {
      label = ' ' + qualityName(part.quality);
    }
    return `${shortNumber(part.units)}${label}`;
  });
  return parts.join(' · ') || 'none';
}

// ----- Businesses ------------------------------------------------------------------------------------------------------
// A business view: a header (name, kind, quality, owner, age), then five tabs. Overview: its status, each line's
// status and the decision log. Workers + Visitors: each line's staff and its customers yesterday. Production: each
// line's recipe and what it made and sold yesterday, and its capacity today. Finances: its money, its reserve and how
// long its money lasts while losing, and each line's price and cost. Store: what each line holds of its output and
// inputs.

/**
 * A production line as it was yesterday (line.lastRound: the last whole day's totals, and its other figures as they
 * stood at the day's end) over the line itself. A line with no whole day yet is itself.
 *
 * @param {ProductionLine} line - the production line
 * @returns {ProductionLine} a read-only view of it as of yesterday
 */
function yesterdayOf(line) {
  if (!line.lastRound) {
    return line;
  }
  return Object.assign(Object.create(line), line.lastRound);
}

/**
 * A line's hiring, for its Workers tab: paused, hiring (at what wage), or wanting staff with nobody free; and, for an
 * exporter, that it isn't exporting when the gateway pays less than a unit's inputs. ('' when there's nothing to say.)
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineStatusFacts(line) {
  const town = app.town;
  const staffCount = staffOf(town, line).length;
  const lines = [];
  if (line.paused) {
    lines.push(`Paused: it let its last ${roleName(line)} go while losing money. It reopens when one would pay for themselves.`);
  } else if ((line.wanted || 0) > staffCount) {
    const open = line.wanted - staffCount;
    const someoneFree = outOfWorkCount(town) > 0 || freeHomes(town).length;
    if (someoneFree) {
      lines.push(`Hiring ${open} at ${money(line.wage)} a day.`);
    } else {
      let who = roleName(line);
      if (open > 1) {
        who = plural(roleName(line));
      }
      lines.push(`Wants ${open} more ${who}, but nobody is free.`);
    }
  }
  if (isExporter(line) && line.exportPays === false) {
    lines.push(`Not exporting: the road out pays ${priceText(exportPrice(town, productOf(line), line.quality))}, less than a unit's inputs (${priceText(line.exportInputs || 0)}), so it makes only what the town buys.`);
  }
  return facts(lines);
}

/**
 * A line's heading inside a business view: its label and what it makes, with the role it hires.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineHeading(line) {
  const good = productOf(line);
  return `<h3>${goodIconWithMark(good, line.quality)} ${line.profile.label} <small class="muted">${roleTitle(line)}</small></h3>`;
}

/**
 * One block per production line, each drawn by a function.
 *
 * @param {Business} business - the business
 * @param {function(ProductionLine): string} renderLine - draws one line's block
 * @returns {string} the HTML
 */
function lineSections(business, renderLine) {
  return business.lines.map(function (line) {
    return `<section class="lineblock">${lineHeading(line)}${renderLine(line)}</section>`;
  }).join('');
}

/**
 * A public utility's price control, for its Overview (stage 3j: the town's works): that the town runs it from
 * public funds, its two price modes (Follow the market: the private works' pricing rule; Set price: the player's price,
 * typed in), and what it charges against what a unit costs it to make.
 *
 * @param {Business} business - a business the town owns
 * @returns {string} the HTML
 */
function townPriceControl(business) {
  const line = business.lines[0];
  const good = productOf(line);
  const mode = townPriceMode(app.town, good);
  let costText = '';
  if (line.cost) {
    costText = ` · costs ${unitPriceText(good, line.cost.total)} to make`;
  }
  let setBox = '';
  if (mode === 'set') {
    const shown = (townPrice(app.town, good) || line.price).toFixed(2);
    const unit = good === 'power' ? 'kWh' : `${SETTINGS.display.litresPerWaterUnit} L`;
    setBox = ` <label class="price-box">$ <input data-town-price="${good}" type="number" min="0.01" step="0.01" inputmode="decimal" value="${shown}" aria-label="The town's ${good} price, dollars per ${unit}"> per ${unit}</label>`;
  }
  const marketTitle = 'Each review it prices like a private works in its place: its cost plus a margin that moves with demand';
  const setTitle = `You choose the price; all the town’s ${good} is sold at it`;
  return '<h3>Price</h3>' +
    `<div class="price-mode" role="group" aria-label="How its ${good} is priced">` +
    `<button data-price-good="${good}" data-water-mode="market" aria-pressed="${mode === 'market'}" title="${marketTitle}">Follow the market</button>` +
    `<button data-price-good="${good}" data-water-mode="set" aria-pressed="${mode === 'set'}" title="${setTitle}">Set price</button>${setBox}</div>` +
    facts([`Charging <b>${unitPriceText(good, line.price)}</b>${costText}`]);
}

/**
 * A public utility's money for its Finances tab (stage 3j): a day's takings, costs and net to the town fund, in plain
 * numbers; a net loss is neutral, "paid from the fund", never red.
 *
 * @param {Business} business - a business the town owns
 * @returns {string} the HTML
 */
function publicUtilityMoney(business) {
  const day = publicUtilityDay(business);
  let when = 'yesterday';
  if (!day.wholeDay) {
    when = 'today so far';
  }
  let netLabel = `to the town fund ${when}`;
  if (day.net < 0) {
    netLabel = `paid from the town fund ${when}`;
  }
  const keyNumbers = tiles([
    [money(day.takings), `takings ${when}`],
    [money(day.costs), `costs ${when}`],
    [money(Math.abs(day.net)), netLabel],
  ]);
  return keyNumbers + `<p class="status" style="--tone:var(--muted)">🏛️ Town utility · run by public funds: its takings go to the town fund and its costs come from it.</p>` +
    `<h4 class="lh">Yesterday</h4>` + dayLedger(business);
}

/**
 * A staff count for a key-number tile: the count big, and the rest (the crew cap, who is being hired or let go) small
 * under it, so it fits the tile. Its text is the same as the count's.
 *
 * @param {string} text - from staffCountText, e.g. "1/2 (3 max) · hiring 1"
 * @returns {string} the HTML
 */
function staffTileText(text) {
  const firstSpace = text.indexOf(' ');
  if (firstSpace < 0) {
    return text;
  }
  return `${text.slice(0, firstSpace)} <small>${text.slice(firstSpace + 1)}</small>`;
}

/**
 * Whether a production line is open at an hour of the day (its building file's hours).
 *
 * @param {ProductionLine} line - the line
 * @param {number} hour - hours after midnight
 * @returns {boolean} true if open then
 */
function openAt(line, hour) {
  const hours = line.profile.hours;
  if (!hours) {
    return false;
  }
  return hour >= hours[0] && hour < hours[1];
}

/**
 * Bars for a line's last hours (stage 3h: line.hours, what it made and sold in each flow; the last
 * display.cardBarFlows of them) and the hour now running, a bar each, with the number over it and the hour it began
 * under every third one back from now (not the first, whose label would run off the left edge). A storable good shows what was made as a paler bar behind what was sold.
 *
 * @param {ProductionLine} line - the line
 * @returns {string} the HTML (an SVG), or '' before its first flow
 */
function hourBars(line) {
  const good = productOf(line);
  const shown = SETTINGS.display.cardBarFlows;
  const record = line.hours || [];
  const bars = record.slice(Math.max(0, record.length - shown)).map(function (hour) {
    return { step: hour.step, made: hour.made, sold: hour.sold };
  });
  if (!bars.length) {
    return '';
  }
  bars.push({ step: bars[bars.length - 1].step + 1, made: line.madeThisHour || 0, sold: line.soldThisHour || 0, now: true });
  const storable = isStorable(good);
  let most = 1;
  for (const bar of bars) {
    most = Math.max(most, bar.sold, storable ? bar.made : 0);
  }
  // power in kWh and water in litres (the owner: units people feel)
  let perUnit = 1;
  if (isUtilityGood(good)) {
    perUnit = displayPerUnit(good);
  }
  const width = 280;
  const barArea = 58;
  const top = 14;
  const slot = width / bars.length;
  const parts = [];
  bars.forEach(function (bar, index) {
    const x = index * slot + slot * 0.12;
    const barWidth = slot * 0.76;
    if (storable && bar.made > 0) {
      const madeHeight = Math.max(2, bar.made / most * barArea);
      parts.push(`<rect x="${x.toFixed(1)}" y="${(top + barArea - madeHeight).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${madeHeight.toFixed(1)}" rx="2" fill="var(--line)"/>`);
    }
    const soldHeight = Math.max(2, bar.sold / most * barArea);
    let fill = 'var(--c-wages)';
    if (bar.now) {
      fill = 'var(--ink)';
    }
    parts.push(`<rect x="${(x + barWidth * 0.12).toFixed(1)}" y="${(top + barArea - soldHeight).toFixed(1)}" width="${(barWidth * 0.76).toFixed(1)}" height="${soldHeight.toFixed(1)}" rx="2" fill="${fill}"/>`);
    if (bar.sold > 0) {
      parts.push(`<text x="${(x + barWidth / 2).toFixed(1)}" y="${(top + barArea - soldHeight - 3).toFixed(1)}" text-anchor="middle" class="bv">${shortNumber(bar.sold * perUnit)}</text>`);
    }
    let label = '';
    if (bar.now) {
      label = 'now';
    } else if (index > 0 && (bars.length - 1 - index) % 3 === 0) {
      label = hourText((bar.step * flowMinutes() / 60) % 24);
    }
    if (label) {
      parts.push(`<text x="${(x + barWidth / 2).toFixed(1)}" y="${top + barArea + 13}" text-anchor="middle" class="bl">${label}</text>`);
    }
  });
  const hours = Math.round((bars.length - 1) * flowMinutes() / 60);
  let name = plural(GOODS[good].unit);
  if (good === 'power') {
    name = 'kWh';
  } else if (good === 'water') {
    name = 'litres';
  }
  let title = capitalised(name);
  if (good === 'power') {
    title = name;
  }
  let key = `${title} sold, last ${hours} hours`;
  if (storable) {
    key = `${title} sold (and made, pale), last ${hours} hours`;
  }
  return `<div class="bars"><p class="bars-title">${key}</p><svg viewBox="0 0 ${width} ${top + barArea + 18}" role="img" aria-label="${name} sold in each of the last ${hours} hours">${parts.join('')}</svg></div>`;
}

/**
 * A word with a capital first letter: "Bags".
 *
 * @param {string} text - the word
 * @returns {string} the text
 */
function capitalised(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The tile saying whether a business is open now and how many staff are on shift: "Open", "08:00–20:00 · 1 on shift".
 *
 * @param {Business} business - the business
 * @returns {Array<string>} [big, small, tone] for tiles()
 */
function openNowTile(business) {
  const town = app.town;
  const hour = minuteOfDay(app.streetTime) / 60;
  let onShift = 0;
  let open = false;
  const hours = [];
  for (const line of business.lines) {
    const lineHours = line.profile.hours;
    if (lineHours) {
      hours.push(`${hourText(lineHours[0])}–${hourText(lineHours[1])}`);
    }
    if (openAt(line, hour)) {
      open = true;
      onShift += staffOf(town, line).length;
    }
  }
  const hoursText = [...new Set(hours)].join(', ');
  // a power plant or water works supplies its grid round the clock (stage 3i); its hours are only its staff's shift
  const suppliesAllDay = business.lines.every(line => isUtility(line));
  if (suppliesAllDay) {
    return ['Round the clock', `staff ${hoursText} · ${onShift} on shift`, 'good'];
  }
  if (!open) {
    return ['Closed', `now · opens ${hoursText}`, 'muted'];
  }
  return ['Open', `${hoursText} · ${onShift} on shift`, 'good'];
}

/**
 * The tile for what a line sold in the last hour (stage 3h: the last flow of its hourly record), with what it made when
 * that differs (a storable good) and its rate a day over the last check-in's worth of flows: "1 bag", "sold in the last
 * hour · about 22 a day at this rate".
 *
 * @param {ProductionLine} line - the line
 * @returns {Array<string>} [big, small] for tiles()
 */
function lastHourTile(line) {
  const good = productOf(line);
  const last = lastFlows(line, 1);
  let small = `sold in the last ${flowStepText()}`;
  if (isStorable(good) && last.made > 0) {
    small += ` · made ${shortNumber(last.made)}`;
  }
  const recent = lastFlows(line, flowsPerCheckIn());
  if (recent.flows > 0) {
    const aDay = recent.sold / (recent.flows * flowMinutes()) * 1440;
    let rate = shortNumber(aDay);
    if (isUtilityGood(good)) {
      rate = amountText(good, aDay);
    }
    small += ` · about ${rate} a day at this rate`;
  }
  if (isUtilityGood(good)) {
    return [amountText(good, last.sold), small];
  }
  return [unitsOf(last.sold, good), small];
}

/**
 * A tile for power or water gone short, from the building's "power short" or "water short" cause, in kWh or litres.
 *
 * @param {object} found - the cause (powerShort or waterShort)
 * @returns {Array<string>} [big, small, tone] for tiles()
 */
function shortTile(found) {
  const good = found.numbers.good;
  if (found.numbers.noSupply) {
    return ['none', `${good}: no supply`, 'bad'];
  }
  return [amountText(good, found.numbers.short), `${good} gone short lately`, 'bad'];
}

/**
 * A business's Overview, now first (stage 3f): its status pill (its main cause, or "Running well"); a strip of big
 * numbers (open or closed now and staff on shift, what each line sold in the last hour, staff as 1/1 (3 max),
 * a farm's or logging camp's land in tiles, profit a day, and power or water only when short); each working line's recipe,
 * what it made today and what holds it back (stage 5c); bars for each line's last hours (stage 3h); its other causes; for the town's
 * works its price lever; and its latest decisions. Who is inside now is on Workers + Visitors; yesterday's totals on
 * Finances.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function businessOverview(business) {
  const town = app.town;
  const causes = causesNow(business);
  let staff = 0;
  let wanted = 0;
  let crewCap = 0;
  for (const line of business.lines) {
    staff += staffOf(town, line).length;
    wanted += line.wanted || 0;
    crewCap += maxWorkersOf(line);
  }
  let profitTone = 'good';
  if ((business.profitEMA || 0) < 0) {
    profitTone = 'bad';
  }
  const numbers = [openNowTile(business)];
  for (const line of business.lines.slice(0, 2)) {
    numbers.push(lastHourTile(line));
  }
  numbers.push([staffTileText(staffCountText(staff, wanted, crewCap)), 'staff']);
  // a farm's fields or a logging camp's woods (stage 3g): "112 tiles: 78% of a full farm"
  const claim = claimRules(business.type);
  if (claim) {
    const claimed = (business.claim || []).length;
    const label = BUSINESS_TYPES[business.type].label.toLowerCase();
    numbers.push([String(claimed), `tiles: ${percentText(claimed / claim.max)} of a full ${label}`]);
  }
  if (isTownOwned(business)) {
    // a public utility's money is the town fund's: never red (stage 3j)
    const net = business.profitEMA || 0;
    let label = 'to the town fund a day';
    if (net < 0) {
      label = 'paid from the town fund a day';
    }
    numbers.push([money(Math.abs(net)), label]);
  } else {
    numbers.push([signedMoney(business.profitEMA || 0), 'profit a day', profitTone]);
  }
  for (const found of causes) {
    if (found.cause === 'powerShort' || found.cause === 'waterShort') {
      numbers.push(shortTile(found));
    }
  }
  const bars = business.lines.slice(0, 2).map(hourBars).join('');
  let townOwned = '';
  if (isTownOwned(business)) {
    townOwned = townPriceControl(business);
  }
  const decisions = decisionList(business, 3) || '<p class="facts">None yet.</p>';
  const working = business.lines.map(workingLine).join('');
  return statusPill(causes, business) + tiles(numbers, 'now') + working + bars + otherCauses(causes, business) + townOwned + '<h3>Latest decisions</h3>' + decisions + debugButtons(business);
}

/**
 * Whether a business has anything to do with a utility: a line that uses it, or one that makes it.
 *
 * @param {Business} business - the business
 * @param {string} good - 'power' or 'water'
 * @returns {boolean} true if it uses or makes it
 */
function usesUtility(business, good) {
  return business.lines.some(function (line) {
    if (productOf(line) === good) {
      return true;
    }
    const recipe = recipeOf(line);
    return Boolean(recipe && recipe.inputs && good in recipe.inputs);
  });
}

/**
 * The lines about the power grid and the water network a building is on (grid-report.js): for every home, and for a
 * business that uses or makes power or water.
 *
 * @param {object} building - a business or home
 * @returns {string} the HTML, or ''
 */
function gridFacts(building) {
  const lines = [];
  for (const good of ['power', 'water']) {
    if (building.kind === 'firm' && !usesUtility(building, good)) {
      continue;
    }
    const line = buildingGridLine(app.town, building, undefined, good);
    if (line) {
      lines.push(line);
    }
  }
  if (!lines.length) {
    return '';
  }
  return facts(lines);
}

/**
 * The debug buttons on a business card: close it, bring in a worker, change its quality.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function debugButtons(business) {
  if (!business.open) {
    return '';
  }
  let buttons = `<button data-dbg="close" data-id="${business.id}">Close</button> <button data-dbg="addWorker" data-id="${business.id}">Add a worker</button>`;
  for (const quality of BUSINESS_TYPES[business.type].qualities || []) {
    if (quality && quality !== business.quality) {
      buttons += ` <button data-dbg="changeQuality" data-id="${business.id}" data-quality="${quality}">Make ${qualityName(quality)}</button>`;
    }
  }
  return `<p class="debug"><small class="muted">Debug:</small> ${buttons}</p>`;
}

/**
 * The town's shipments in its last whole check-in (or in the check-in so far, before one has finished), with that
 * check-in's number, for a line's deliveries.
 *
 * @returns {{goods: Array<object>, round: number}} the shipments and the check-in they were in
 */
function lastCheckInGoods() {
  const town = app.town;
  if (town.lastRoundGoods && town.lastRoundGoods.length) {
    return { goods: town.lastRoundGoods, round: town.round - 1 };
  }
  return { goods: town.goods || [], round: town.round };
}

/**
 * A line's workers: a slot for each job up to its crew cap (filled = staff, outline = an open job, faded = a job it
 * isn't hiring for); a row per worker (their name, linked to their card, a face for their wellbeing, their household,
 * speed and commute, "new" for their first day); open jobs; and what each worker makes a day.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function staffBlock(line) {
  const town = app.town;
  const staff = staffOf(town, line);
  const crewCap = maxWorkersOf(line);
  const wanted = Math.max(line.wanted || 0, staff.length);
  const slots = [];
  for (let i = 0; i < crewCap; i++) {
    let kind = 'closed';
    let title = 'not hiring for this job';
    if (i < staff.length) {
      kind = 'on';
      title = 'filled';
    } else if (i < wanted) {
      kind = 'open';
      title = 'open: hiring';
    }
    slots.push(`<span class="slot ${kind}" title="${title}"></span>`);
  }
  const rows = staff.map(function (worker) {
    let newTag = '';
    if (worker.jobSince != null && town.round - worker.jobSince <= NEW_FOR_DAYS * checkInsPerDay()) {
      newTag = ' <span class="new">new</span>';
    }
    let commuteText = 'can’t get there';
    const commute = commuteMinutes(town, worker);
    if (Number.isFinite(commute)) {
      commuteText = `${minutesText(commute)} commute`;
      const late = lateToday(town, worker, line);
      if (late !== null && late > 0.5) {
        commuteText += `, ${minutesText(late)} late today`;
      }
    }
    return `<li><span class="face" title="happiness ${percentText(worker.wb)}">${face(worker.wb)}</span><span class="nm">${link(worker.id)}${newTag}</span><span class="muted">of ${nameOf(worker.household)} · speed ${percentText(staffSpeed(worker.wb))} · ${commuteText}</span></li>`;
  }).join('');
  const hiringRows = [];
  for (let i = staff.length; i < wanted; i++) {
    hiringRows.push(`<li class="hiring"><span class="face">🪧</span><span class="nm">Now hiring</span><span class="muted">${money(line.wage)} a day</span></li>`);
  }
  const recipe = recipeOf(line);
  const product = productOf(line);
  let perWorkerText = '';
  if (staff.length && recipe.labour > 0) {
    const efficiency = line.eff ?? 1;
    const perWorker = efficiency / recipe.labour;
    const total = Math.min(staff.length * perWorker, maxOutputOf(line));
    perWorkerText = facts([`Each makes <b>${shortNumber(perWorker)}</b> ${plural(GOODS[product].unit)} a day at ${percentText(efficiency)} efficiency (${shortNumber(1 / recipe.labour)} at 100%) · ${staff.length} × ${shortNumber(perWorker)} = <b>${shortNumber(total)}</b> a day, before anyone is late`]);
  }
  let list = '';
  if (rows || hiringRows.length) {
    list = `<ul class="wk">${rows}${hiringRows.join('')}</ul>`;
  }
  const staffText = staffCountText(staff.length, line.wanted || 0, crewCap);
  const wage = facts([`Wage ${money(line.wage)} a day · crew cap ${crewCap}`]);
  return `<div class="staff"><span class="lab">👷 ${roleTitle(line)}</span><span class="slots" title="staff ${staffText}">${slots.join('')}</span><b>${staffText}</b></div>${wage}${list}${perWorkerText}`;
}

/**
 * A line's customers: yesterday's sales and customers turned away, and the households that count it as their usual
 * place.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineVisitors(line) {
  const town = app.town;
  const good = productOf(line);
  const last = yesterdayOf(line);
  const regulars = households(town).filter(household => Object.values(household.usual || {}).includes(line.id));
  let awayText = '';
  if ((last.unmetT || 0) > 0.05) {
    awayText = ` · <span class="bad">${shortNumber(last.unmetT)} turned away</span>`;
  }
  let lines = [NO_WHOLE_DAY];
  if (line.lastRound) {
    lines = [`Customers yesterday: <b>${unitsOf(last.servedT || 0, good)}</b> sold${awayText}`];
  }
  if (SHOP_GOODS.includes(good)) {
    let names = regulars.slice(0, 8).map(household => link(household.id)).join(', ');
    if (regulars.length > 8) {
      names += ` and ${regulars.length - 8} more`;
    }
    lines.push(`Regulars: ${regulars.length} households${regulars.length ? ': ' + names : ''}`);
  }
  return facts(lines);
}

/**
 * The arrows from a recipe's input boxes to its efficiency gauge.
 *
 * @param {number} inputCount - how many input boxes
 * @returns {string} the SVG
 */
function flowArrows(inputCount) {
  const height = Math.max(1, inputCount) * 34;
  const width = 30;
  const middle = height / 2;
  const curves = [];
  for (let i = 0; i < inputCount; i++) {
    const y = 17 + i * 34;
    curves.push(`<path d="M2 ${y} C ${width * 0.6} ${y}, ${width * 0.4} ${middle}, ${width - 4} ${middle}" />`);
  }
  return `<svg class="fa" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.4">${curves.join('')}</g><path d="M${width - 7} ${middle - 4} L${width - 1} ${middle} L${width - 7} ${middle + 4}" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
}

/**
 * The efficiency gauge: green from 80%, amber from 60%, red below.
 *
 * @param {number} efficiency - staff speed × the input quality factor
 * @returns {string} the HTML
 */
function efficiencyGauge(efficiency) {
  const title = 'Efficiency: the worker-days a unit takes are divided by this. It is staff speed × the input quality factor; materials, power and water are divided by the input quality factor alone.';
  return ringGauge(efficiency, 'efficiency', title, shareColor(efficiency, 0.6));
}

/**
 * What makes up a line's efficiency, drawn: its staff's speed (their faces) × the quality of the material it uses
 * against the quality its recipe expects (the worst ingredient counts).
 *
 * @param {ProductionLine} line - the line as of yesterday (yesterdayOf, or itself)
 * @returns {string} the HTML
 */
function efficiencyBreakdown(line) {
  const staff = staffOf(app.town, line);
  const speed = line.speed ?? 1;
  const parts = [];
  let faces = '👷';
  if (staff.length) {
    faces = staff.map(worker => face(worker.wb)).join('');
  }
  parts.push(`<span class="ef" title="Staff speed: from 50% for the unhappiest worker to 125% for the happiest, the share of a worker-day they get done">${faces} <b>${percentText(speed)}</b></span>`);
  const material = materialOf(recipeOf(line));
  const items = (line.ingredientFactors || []).filter(item => item.mostly);
  let worst = null;
  if (items.length > 1) {
    worst = items[0];
    for (const item of items) {
      if (item.factor < worst.factor) {
        worst = item;
      }
    }
  }
  /**
   * One ingredient's chip: the quality it mostly uses → the quality it expects, and its factor.
   *
   * @param {object} item - {expected, mostly, factor}
   * @returns {string} the HTML
   */
  function chip(item) {
    const differs = item.mostly !== item.expected;
    let title = `${qualityName(item.expected)} ${GOODS[material].label.toLowerCase()}: uses mostly ${qualityName(item.mostly)}`;
    if (worst === item) {
      title += ' · the worst ingredient, so it sets the factor';
    }
    let expectedChip = '';
    if (differs) {
      expectedChip = `<span class="muted">→</span>${qualityChip(item.expected)}`;
    }
    return `<span class="ef${worst === item ? ' worst' : ''}" title="${title}">${goodIcon(material)} ${qualityChip(item.mostly)}${expectedChip} <b>${percentText(item.factor)}</b></span>`;
  }
  if (items.length === 1) {
    parts.push(chip(items[0]));
  } else if (items.length > 1) {
    parts.push(`<span class="efl">worst of ${items.map(chip).join(' ')}</span>`);
  }
  return `<div class="effk">${parts.join('<span class="x">×</span>')}<span class="x">=</span><b class="eftot">${percentText(line.eff ?? speed)}</b></div>`;
}

/**
 * A line's recipe yesterday, drawn: a box for each input (what it used for yesterday's output, filled to the share of
 * its plan's needs it had at the day's last check-in; a material gets one box per ingredient) → the efficiency gauge →
 * the output box (made, or for a service sold, yesterday); then what makes up efficiency.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function recipeFlow(line) {
  const last = yesterdayOf(line);
  const recipe = recipeOf(line);
  const product = productOf(line);
  const made = last.made || 0;
  const efficiency = Math.max(1e-9, last.eff ?? 1);
  const inputs = [];
  for (const good of Object.keys(recipe.inputs)) {
    if (isMaterial(good)) {
      for (const ingredient of recipe.ingredients) {
        if (ingredient.good === good) {
          inputs.push({ good, ingredient });
        }
      }
    } else {
      inputs.push({ good, ingredient: null });
    }
  }
  const shortages = [];
  const boxes = inputs.map(function ({ good, ingredient }) {
    let perUnitAmount = recipe.inputs[good];
    let quality = null;
    let label = GOODS[good].label.toLowerCase();
    let key = good;
    if (ingredient) {
      perUnitAmount = ingredient.amount;
      quality = ingredient.quality;
      label = `${qualityName(quality)} ${GOODS[good].label.toLowerCase()}`;
      key = good + '|' + quality;
    }
    perUnitAmount /= efficiency;
    const used = perUnitAmount * made;
    let share = (last.supplyShare || {})[key] ?? 1;
    let unitWord = plural(GOODS[good].unit);
    if (GOODS[good].unit === 'unit') {
      unitWord = '';
    }
    let title = `${unitsOf(perUnitAmount, good)} of ${label} a ${GOODS[product].unit} × ${shortNumber(made)} · it had ${percentText(share)} of what its plan needed`;
    if (isUtilityGood(good)) {
      share = 1;
      title = `${unitsOf(perUnitAmount, good)} of ${label} a ${GOODS[product].unit} × ${shortNumber(made)} · the building's meter bills whole units, carrying any part of a unit to the next bill`;
    }
    const short = share < 0.995;
    if (short) {
      shortages.push(`${goodIconWithMark(good, quality)} ${percentText(share)}`);
    }
    return `<div class="ib${short ? ' short' : ''}" title="${title}"><span class="ibf" style="width:${share * 100}%"></span>${goodBadge(good, quality)}<b>${shortNumber(used)}</b><small>${unitWord}</small></div>`;
  }).join('');
  let qualityChipHtml = '';
  if (line.quality) {
    qualityChipHtml = `<span class="otc">${qualityChip(line.quality)}</span>`;
  }
  let shortText = '';
  if (shortages.length) {
    shortText = `<p class="shortwhy">⚠️ Short of inputs: it had ${shortages.join(' · ')} of what its plan needed</p>`;
  }
  let madeWord = 'made yesterday';
  if (!isStorable(product)) {
    madeWord = 'sold yesterday (made to order)';
  }
  return `<div class="flow"><div class="ins">${boxes}</div>${flowArrows(inputs.length)}${efficiencyGauge(last.eff ?? 1)}<span class="fa1">→</span>
    <div class="ob" title="${madeWord}"><span class="ot">×${shortNumber(made)} ${goodBadge(product, null)}</span>${qualityChipHtml}<small>${madeWord}</small></div></div>
    ${efficiencyBreakdown(last)}${shortText}`;
}

/**
 * What a line has made so far today (a service: sold, since it is made to order).
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} units
 */
function doneToday(line) {
  // a new day's first check-in hasn't reached this business yet: the day's tallies still hold yesterday's
  if (checkInOfDay(app.town.round) === 0 && !reviewedThisCheckIn(line.business)) {
    return 0;
  }
  // made (a meal or coffee line: sold) at the day's earlier check-ins, and since its last review
  return ((line.dayTally && line.dayTally.made) || 0) + (line.made || 0);
}

/**
 * The one thing holding a line back, in a few words with its icon (engine lineLimit); the whole sentence on hover.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineLimitText(line) {
  const found = lineLimit(app.town, line);
  const product = productOf(line);
  const numbers = found.numbers;
  if (found.cause) {
    let words = CAUSES[found.cause].label;
    if (found.cause === 'inputsShort' && numbers.good) {
      words = `short of ${GOODS[numbers.good].label.toLowerCase()}`;
    } else if (found.cause === 'staffSlow') {
      words = `staff at ${percentText(numbers.speed)} speed`;
    } else if (found.cause === 'staffLimit') {
      words = `${numbers.open} ${numbers.open === 1 ? 'job' : 'jobs'} not filled`;
    } else if (found.cause === 'fewCustomers') {
      words = `customers: ${percentText(numbers.util)} busy`;
    }
    return `<p class="held ${severityTone(found.severity)}" title="${causeText(found)}"><span aria-hidden="true">${CAUSE_ICONS[found.cause]}</span> Held back by: <b>${words}</b></p>`;
  }
  if (found.limit === 'sales') {
    let expects = amountWords(product, numbers.expects);
    if (isUtilityGood(product)) {
      expects = shortAmount(product, numbers.expects);
    }
    return `<p class="held good"><span aria-hidden="true">✓</span> Makes what it sells: <b>about ${expects}</b> a day</p>`;
  }
  if (found.limit === 'building') {
    return `<p class="held"><span aria-hidden="true">🏠</span> Held back by: <b>the building’s size</b>, ${amountWords(product, numbers.couldMake)} a day at most</p>`;
  }
  const staffWord = numbers.staff === 1 ? roleName(line) : plural(roleName(line));
  return `<p class="held"><span aria-hidden="true">👷</span> Held back by: <b>its ${numbers.staff} ${staffWord}</b>, ${amountWords(product, numbers.couldMake)} a day at most</p>`;
}

/**
 * A working line on the Overview (stage 5c): its recipe (inputs with amounts → workers → output), what it has made today
 * of what it can make in a day, and the one thing holding it back.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function workingLine(line) {
  const product = productOf(line);
  const done = doneToday(line);
  const couldMake = line.capDay || 0;
  let shortOf = null;
  if (line.inputShort) {
    shortOf = scarcestInput(line);
  }
  let doneWord = 'made today';
  if (!isStorable(product)) {
    doneWord = 'made and sold today';
  }
  let width = 0;
  if (couldMake > 0) {
    width = Math.min(100, done / couldMake * 100);
  }
  return `<section class="wline"><h4>${line.profile.label}</h4>${recipeStrip(recipeOf(line), product, line.quality, shortOf)}
    <div class="wmade"><b>${shortAmount(product, done)}</b> ${doneWord}<span class="muted"> of ${shortAmount(product, couldMake)} it can make in a day</span></div>
    <div class="wbar" aria-hidden="true"><span style="width:${width}%"></span></div>
    ${lineLimitText(line)}</section>`;
}

/**
 * The capacity bar for today: what the line has made so far today (a service: sold, made to order), what it can make
 * in a day and its output cap; underneath, the chain from its staff to what it can make in a day (staff at 100% ×
 * speed × time at work after commutes × input quality), and how it plans.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function capacityBar(line) {
  const town = app.town;
  const recipe = recipeOf(line);
  const product = productOf(line);
  const staff = staffOf(town, line);
  const outputCap = maxOutputOf(line);
  const done = doneToday(line);
  let doneWord = 'sold so far today (made to order)';
  if (isStorable(product)) {
    doneWord = 'made so far today';
  }
  const couldMake = line.capDay || 0;
  /**
   * A width on the bar for some units, as a percentage of the output cap.
   *
   * @param {number} units - the units
   * @returns {number} the width, 0–100
   */
  function widthOf(units) {
    return Math.max(0, Math.min(100, units / outputCap * 100));
  }
  let chain = '';
  if (staff.length && recipe.labour > 0) {
    const atFull = staff.length / recipe.labour;
    const work = staffWork(town, line);
    let speeds = 0;
    for (const person of staff) {
      speeds += staffSpeed(person.wb);
    }
    const onTime = speeds > 0 ? work.work / speeds : 1;
    const chips = [`<span class="ef" title="Its staff at 100%, a day">👷 <b>${shortNumber(atFull)}</b></span>`];
    chips.push(`<span class="ef" title="Staff speed (50–125%, by their happiness)">⚙️ <b>${percentText(line.speed ?? 1)}</b></span>`);
    if (onTime < 0.995) {
      chips.push(`<span class="ef short" title="The share of its staff who can get to work at all (one with no way there adds nothing)">🚶 <b>${percentText(onTime)}</b></span>`);
    }
    if ((line.qualityF ?? 1) < 0.995 || (line.qualityF ?? 1) > 1.005) {
      chips.push(`<span class="ef" title="Input quality factor">${goodIcon(materialOf(recipe) || product)} <b>${percentText(line.qualityF ?? 1)}</b></span>`);
    }
    let result = `<b class="eftot">${shortNumber(couldMake)}</b>`;
    if (line.limitBy === 'outputCap') {
      result += ' <span class="muted">(its output cap)</span>';
    }
    chain = `<div class="effk chain">${chips.join('<span class="x">×</span>')}<span class="x">=</span>${result}<span class="muted">can make in a day</span></div>`;
  }
  let staffWord = plural(roleName(line));
  if (staff.length === 1) {
    staffWord = roleName(line);
  }
  const margin = percentPrecise(SETTINGS.production.planMargin);
  const every = hoursText(hoursPerCheckIn());
  let planText = `Expects to sell ${shortNumber(expectedSales(line))} a day`;
  if (isUtility(line)) {
    planText = plantOfferText(line);
  } else if (isExporter(line) && line.exportPays !== false) {
    planText = `Makes all it can, its share of a day’s output every ${every}, a little each ${flowStepText()}: exporting pays (the gateway takes what the town doesn't buy)`;
  } else if (isStorable(product)) {
    planText += `; keeps that and ${margin} more in store, never past its store’s ${shortNumber(storageCap(line.profile, product))}, planning up to its share of a day’s output every ${every} and making it a little each ${flowStepText()}`;
  } else if (sellsByOpeningHours(line)) {
    const hours = line.profile.hours || [0, 24];
    planText += `; ${shortNumber(unitsOnSale(line))} more on sale now, of ${shortNumber(line.capT || 0)} it can make in these ${every}. ` +
      `Open ${hourText(hours[0])}–${hourText(hours[1])}: what it can make in a day is shared over its open hours, and what isn’t sold in them is lost`;
  } else {
    planText += `; ${shortNumber(unitsOnSale(line))} more on sale now. What it can make in a day sells first come first served, and once it’s gone it is sold out until midnight`;
  }
  return `<h4 class="lh">Today</h4><div class="cap"><div class="capbar" aria-hidden="true"><span class="now" style="width:${widthOf(couldMake)}%"></span><span class="made" style="width:${widthOf(done)}%"></span></div>
    <div class="capkey"><span><i class="sw made"></i><b>${shortNumber(done)}</b> ${doneWord}</span><span><i class="sw now"></i><b>${shortNumber(couldMake)}</b> can make in a day <small>(${staff.length} ${staffWord})</small></span><span><i class="sw max"></i><b>${shortNumber(outputCap)}</b> output cap a day</span></div>
    ${chain}</div>${facts([planText, ...lostToGridLines(line), ...turnedAwayLines(line)])}`;
}

/**
 * A power plant's or water works' offer to its grid, in a sentence (stage 3i): what it offers an hour, round the clock,
 * at its price, and what its grid took in the last hour (and what went out of town).
 *
 * @param {ProductionLine} line - a line making power or water
 * @returns {string} the text
 */
function plantOfferText(line) {
  const town = app.town;
  const good = productOf(line);
  const key = gridKeyOf(town, good, line.business.id);
  const offer = hourlyRate(good, plantPerHour(app.town, line));
  const gave = flowRate(good, line.lastHourSupplied || 0);
  let text = `Offers ${rateText(good, offer)} to ${gridName(good, key).toLowerCase()}, round the clock (a 24th of what it can make in a day), at ${unitPriceText(good, line.price)}; it gave <b>${rateText(good, gave)}</b> in the last hour`;
  if ((line.lastHourExported || 0) > 0) {
    text += ` and sent ${rateText(good, flowRate(good, line.lastHourExported))} out of town`;
  }
  return text + '. The grid takes the cheapest offers first, and pays each its own price.';
}

/**
 * What a line lost today because its grid was short of power or water ("Lost 3 bags to power or water cuts today"), if
 * anything.
 *
 * @param {ProductionLine} line - the production line
 * @returns {Array<string>} the line, or none
 */
function lostToGridLines(line) {
  const lost = (line.lostToGridT || 0) + ((line.dayTally && line.dayTally.lostToGridT) || 0);
  if (isUtility(line) || !(lost >= 0.5)) {
    return [];
  }
  return [`<span class="bad">Lost ${unitsOf(lost, productOf(line))} to power or water cuts today</span>`];
}

/**
 * For a service (meals, coffee, power, water), the customers it turned away yesterday ("Turned away customers wanting 12
 * meals yesterday"), if any.
 *
 * @param {ProductionLine} line - the production line
 * @returns {Array<string>} the line (none for a storable good, or a service that turned nobody away)
 */
function turnedAwayLines(line) {
  if (isStorable(productOf(line))) {
    return [];
  }
  if (line.lastRound && (line.lastRound.unmetT || 0) > 0.05) {
    return [`<span class="bad">Turned away customers wanting ${unitsOf(line.lastRound.unmetT, productOf(line))} yesterday</span>`];
  }
  return [];
}

/**
 * A little person, for the supply and demand panel: filled if served, hollow and dashed if turned away.
 *
 * @param {boolean} served - whether they were served
 * @returns {string} the SVG
 */
function personIcon(served) {
  return `<svg class="pp${served ? '' : ' away'}" viewBox="0 0 12 18" aria-hidden="true"><circle cx="6" cy="4" r="3"/><path d="M6 7 L6 12 M2 9.5 L10 9.5 M6 12 L2.5 17 M6 12 L9.5 17"/></svg>`;
}

/**
 * Supply and demand yesterday, drawn: what it had to sell over the day (crossed out if unsold and lost, or thrown
 * away) against customers (filled if served, hollow if turned away), with what went abroad.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function supplyDemand(line) {
  const last = yesterdayOf(line);
  if (!line.lastRound) {
    return '';
  }
  const product = productOf(line);
  const exported = last.exportT || 0;
  const soldInTown = Math.max(0, (last.servedT || 0) - exported);
  const away = last.unmetT || 0;
  // what it had to sell over the day: a good, what it sold, threw away and still held at midnight; a service, what it
  // sold and the rest of the day's allowance, lost at midnight
  let lost = last.wasteT || 0;
  let lostWord = 'thrown away over its store’s cap';
  let heldAtMidnight = 0;
  for (const part of listByQuality(last.outputStock || {}, product)) {
    heldAtMidnight += part.units;
  }
  let onSale = (last.servedT || 0) + lost + heldAtMidnight;
  if (!isStorable(product)) {
    lost = last.unsoldT || 0;
    lostWord = 'unsold and lost';
    onSale = (last.servedT || 0) + lost;
  }
  const biggest = Math.max(onSale, soldInTown + away + exported);
  const perIcon = [1, 2, 5, 10, 20, 50, 100].find(size => biggest / size <= 12) || 200;
  /**
   * How many icons stand for some units.
   *
   * @param {number} units - the units
   * @returns {number} the icon count
   */
  function iconCount(units) {
    return Math.round(units / perIcon);
  }
  const unitIcons = [];
  for (let i = 0; i < iconCount(onSale); i++) {
    const crossed = i >= iconCount(onSale) - iconCount(lost);
    unitIcons.push(`<span class="ui${crossed ? ' waste' : ''}">${goodIcon(product)}</span>`);
  }
  const people = [];
  for (let i = 0; i < iconCount(soldInTown); i++) {
    people.push(personIcon(true));
  }
  for (let i = 0; i < iconCount(exported); i++) {
    people.push('<span class="ui">🌍</span>');
  }
  for (let i = 0; i < iconCount(away); i++) {
    people.push(personIcon(false));
  }
  const none = '<span class="muted">—</span>';
  const supplyNotes = [`<b>${shortNumber(onSale)}</b> on sale over the day`];
  if (lost > 0.05) {
    supplyNotes.push(`<span class="bad">${shortNumber(lost)} ${lostWord}</span>`);
  }
  const demandNotes = [`<b>${shortNumber(soldInTown)}</b> sold in town`];
  if (exported > 0.05) {
    demandNotes.push(`${shortNumber(exported)} exported`);
  }
  if (away > 0.05) {
    demandNotes.push(`<span class="bad">${shortNumber(away)} turned away</span>`);
  }
  let perIconText = '';
  if (perIcon > 1) {
    perIconText = ` · each icon = ${perIcon}`;
  }
  return `<h4 class="lh">Supply and demand <small class="muted">yesterday${perIconText}</small></h4>
    <div class="sd"><div><div class="sdh">Supply</div><div class="icons">${unitIcons.join('') || none}</div><div class="sdb">${supplyNotes.join(' · ')}</div></div>
    <div><div class="sdh">Demand</div><div class="icons">${people.join('') || none}</div><div class="sdb">${demandNotes.join(' · ')}</div></div></div>`;
}

/**
 * One line's part of the Workers + Visitors tab: its staff and open jobs (its customers follow, lineVisitors).
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineWorkers(line) {
  return staffBlock(line);
}

/**
 * One line's part of the Production tab: yesterday's recipe drawn (inputs → efficiency → output), today's capacity,
 * plan and selling out, and yesterday's supply and demand.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineProduction(line) {
  let yesterday = `<h4 class="lh">Yesterday</h4><p class="facts">${NO_WHOLE_DAY}</p>`;
  if (line.lastRound) {
    yesterday = `<h4 class="lh">Yesterday</h4>${recipeFlow(line)}`;
  }
  return yesterday + capacityBar(line) + supplyDemand(line);
}

/**
 * A line's price, with its trend over the last few days (and what exporting would bring, for an exporter), and what
 * the price is doing and why.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function priceLine(line) {
  const product = productOf(line);
  const history = line.ph || [];
  let before = line.price;
  if (history.length > 1) {
    before = history[0];
  }
  // the history has the price at each check-in
  const over = checkInsText(Math.max(1, history.length - 1));
  const change = line.price / before - 1;
  let arrow = `<span class="muted" title="steady over ${over}">→</span>`;
  if (change >= 0.01) {
    arrow = `<span class="up" title="+${percentText(change)} over ${over}">⇧</span>`;
  } else if (change <= -0.01) {
    arrow = `<span class="dn" title="−${percentText(-change)} over ${over}">⇩</span>`;
  }
  let trendLine = '';
  if (history.length > 2) {
    trendLine = sparklineSvg({
      line: history,
      width: 72,
      height: 18,
      title: `Its price each time it took stock, over the last ${over}: from ${priceText(before)} to ${priceText(line.price)}`,
    });
  }
  let exportText = '';
  if (isExporter(line)) {
    exportText = ` <span class="muted">· the gateway pays ${priceText(exportPrice(app.town, product, line.quality))}</span>`;
  }
  // numbers first: cost, target and wage in one line; the rule's reason and the cost's parts in its tooltip
  const parts = [];
  let title = line.priceWhy || '';
  if (line.cost) {
    parts.push(`costs <b>${priceText(line.cost.total)}</b> to make`);
    parts.push(`aims for ${priceText(line.target ?? line.cost.total)}`);
    const costParts = Object.entries(line.cost.parts).map(([part, value]) => `${part} ${priceText(value)}`);
    title += `. Unit cost ${priceText(line.cost.total)} (${costParts.join(', ')}) and its margin give the target.`;
  }
  const most = affordableWage(app.town, line);
  let wageText = `wage ${money(line.wage)} a day`;
  if (isFinite(most)) {
    wageText += ` (affords ${money(most)})`;
  }
  parts.push(wageText);
  const summary = `<p class="facts" title="${title.replace(/"/g, '&quot;')}">${parts.join(' · ')}</p>`;
  return `<div class="pline"><span class="lab">Price</span><b>${priceText(line.price)}</b><span>/ ${goodIconWithMark(product, line.quality)}</span>${arrow}${trendLine}${exportText}</div>` + summary;
}

/**
 * A line's ledger for yesterday, from its day's totals (line.lastRound): what it sold (in town or exported) and took
 * in, what it cost (the inputs it used, wages, bills and haulage: takings less profit), and its profit. The business's
 * ledger above has the payments by category.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineLedger(line) {
  if (!line.lastRound) {
    return `<h4 class="lh">Yesterday</h4><p class="facts">${NO_WHOLE_DAY}</p>`;
  }
  const last = line.lastRound;
  const product = productOf(line);
  const sold = last.servedT || 0;
  const exported = last.exportT || 0;
  const takings = last.revT || 0;
  const profit = last.profitT || 0;
  let split = '';
  if (exported > 0.05) {
    split = ` <small class="muted">${shortNumber(sold - exported)} in town, ${shortNumber(exported)} exported</small>`;
  }
  const rows = [];
  rows.push(`<tr><td>sold</td><td>${goodIconWithMark(product, line.quality)} ${unitsOf(sold, product)}${split}</td><td class="num">+${money(takings)}</td></tr>`);
  rows.push(`<tr><td>costs</td><td><small class="muted">inputs used, wages, bills, haulage</small></td><td class="num">−${money(takings - profit)}</td></tr>`);
  rows.push(`<tr class="net"><td>profit</td><td></td><td class="num">${signedMoney(profit)}</td></tr>`);
  let note = '';
  if (line.business.lines.length > 1) {
    note = facts([`This line's profit: ${signedMoney(line.profitEMA || 0)} a day (recent average)`]);
  }
  return `<h4 class="lh">Yesterday</h4><table class="ledger">${rows.join('')}</table>${note}`;
}

/**
 * One line's part of the Finances tab: its price and why, and its ledger for yesterday.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineFinances(line) {
  return priceLine(line) + lineLedger(line);
}

/**
 * A stock level against its cap, as a small bar and "120 / 300".
 *
 * @param {number} units - units in stock
 * @param {number} cap - the storage cap
 * @returns {string} the HTML
 */
function stockLevel(units, cap) {
  let width = 0;
  if (cap > 0) {
    width = Math.max(0, Math.min(100, units / cap * 100));
  }
  return `<span class="capbar stockbar" aria-hidden="true"><span class="now" style="width:${width}%"></span></span> <b>${shortNumber(units)}</b> <span class="muted">/ ${shortNumber(cap)}</span>`;
}

/**
 * A store's rows for a table of what's kept: one row with its total against its cap (a bar), then one row for each
 * quality it holds.
 *
 * @param {string} label - the HTML for the total row's name
 * @param {string} title - a hover title for the total row
 * @param {string} good - the good
 * @param {Object<string, number>} store - the inventory it is kept in
 * @param {number} cap - the most it can hold
 * @returns {string} the HTML rows
 */
function storeRows(label, title, good, store, cap) {
  const held = listByQuality(store, good).filter(part => part.units > 0.005);
  let total = 0;
  for (const part of held) {
    total += part.units;
  }
  const rows = [`<tr><td title="${title}">${label}</td><td class="num">${stockLevel(total, cap)}</td></tr>`];
  for (const part of held) {
    if (part.quality) {
      rows.push(`<tr class="kq"><td>${qualityChip(part.quality)}</td><td class="num">${unitsOf(part.units, good)}</td></tr>`);
    }
  }
  return rows.join('');
}

/**
 * A line's stores: what it holds now of its output and each input against its building's storage caps (a bar each, by
 * quality); then yesterday's goods: made, sold and thrown away; the deliveries of the last check-in (with its hours);
 * and what a change of quality threw away.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineStock(line) {
  const recipe = recipeOf(line);
  const product = productOf(line);
  const kept = [];
  if (isStorable(product)) {
    kept.push(storeRows(`${goodBadge(product, null)} ${GOODS[product].label}`, 'What it made and hasn’t sold yet', product, line.outputStock, storageCap(line.profile, product)));
  }
  for (const good of Object.keys(recipe.inputs)) {
    if (isUtilityGood(good) || !isStorable(good)) {
      continue;
    }
    kept.push(storeRows(`${goodBadge(good, null)} ${GOODS[good].label} <small class="muted">(input)</small>`, inputStoreTitle(), good, line.inputStock, storageCap(line.profile, good)));
  }
  let keptHtml = '';
  if (kept.length) {
    keptHtml = `<table class="ledger kept">${kept.join('')}</table>`;
  }
  const notes = [];
  if (!isStorable(product)) {
    notes.push(`Keeps no ${GOODS[product].label.toLowerCase()}: a service, made to order (${shortNumber(unitsOnSale(line))} still on sale today).`);
  }
  if (line.qualityChangeLoss) {
    const loss = line.qualityChangeLoss;
    const parts = loss.parts.map(part => `${shortNumber(part.units)} ${goodName(part.good, part.quality)}`);
    notes.push(`${whenText(loss.round)}: changed from ${qualityName(loss.from)} to ${qualityName(loss.to)} and threw away ${parts.join(', ') || 'nothing'}.`);
  }

  // the last check-in's deliveries
  const record = lastCheckInGoods();
  const delivered = new Map();
  for (const shipment of record.goods) {
    if (shipment.to !== line.id || shipment.good === 'labour' || isUtilityGood(shipment.good)) {
      continue;
    }
    const key = shipment.good + '|' + (shipment.quality || '');
    const entry = delivered.get(key) || { good: shipment.good, quality: shipment.quality || null, town: 0, world: 0 };
    entry[shipment.from === 'world' ? 'world' : 'town'] += shipment.units;
    delivered.set(key, entry);
  }
  const deliveryRows = [];
  for (const entry of delivered.values()) {
    const where = entry.world > 0.005 && entry.town > 0.005 ? 'in town and from outside' : (entry.world > 0.005 ? 'from outside' : 'in town');
    deliveryRows.push(`<tr><td>${deliveryRows.length ? '' : 'delivered'}</td><td>${goodBadge(entry.good, entry.quality)} ${goodName(entry.good, entry.quality)} <small class="muted">${where}</small></td><td class="num">${unitsOf(entry.town + entry.world, entry.good)}</td></tr>`);
  }
  const rows = [];
  const last = yesterdayOf(line);
  if (line.lastRound) {
    const madeWord = isStorable(product) ? 'made' : 'made to order';
    rows.push(`<tr><td>${madeWord}</td><td>${goodBadge(product, line.quality)} ${goodName(product, line.quality)}</td><td class="num">${unitsOf(last.made || 0, product)}</td></tr>`);
    rows.push(`<tr><td>sold</td><td></td><td class="num">${unitsOf(last.servedT || 0, product)}</td></tr>`);
    if ((last.wasteT || 0) > 0.05) {
      rows.push(`<tr><td>thrown away</td><td class="bad">over its store’s cap</td><td class="num bad">${unitsOf(last.wasteT, product)}</td></tr>`);
    }
    for (const good in last.inputWasteT || {}) {
      if (last.inputWasteT[good] > 0.005) {
        rows.push(`<tr><td>thrown away</td><td class="bad">${GOODS[good].label.toLowerCase()} over its store’s cap</td><td class="num bad">${unitsOf(last.inputWasteT[good], good)}</td></tr>`);
      }
    }
  }
  let lastHtml = `<h4 class="lh">Yesterday</h4><p class="facts">${NO_WHOLE_DAY}</p>`;
  if (rows.length) {
    lastHtml = `<h4 class="lh">Yesterday</h4><table class="ledger stock">${rows.join('')}</table>`;
  }
  let deliveriesHtml = '';
  if (deliveryRows.length) {
    deliveriesHtml = `<h4 class="lh">Deliveries <small class="muted">${checkInHours(record.round)}</small></h4><table class="ledger stock">${deliveryRows.join('')}</table>`;
  }
  return `<h4 class="lh" title="${inputStoreTitle()}">In store now</h4>${keptHtml}${facts(notes)}${lastHtml}${deliveriesHtml}`;
}

/**
 * How a maker buys its inputs, for the Store tab's tooltips (stage 3j): every few hours, what it plans to make then and
 * a day's expected use more, the whole store only when they come cheap, and never more than its cash covers.
 *
 * @returns {string} the text
 */
function inputStoreTitle() {
  const cheap = percentText(SETTINGS.production.cheapBelowShare);
  return `Every ${hoursText(hoursPerCheckIn())} it buys the inputs for what it plans to make then and ${daysText(SETTINGS.production.inputBufferDays)} of its expected use more; it fills its store only when they sell at ${cheap} of their usual price or less, and never spends past its cash.`;
}

/**
 * A business's money, numbers first (stage 3j): money left (cash and inputs held, what the closing rule reads), profit a
 * day and yesterday, and while losing, about how many days its money lasts; why it is struggling, in a line or two from
 * its causes with their figures (none when nothing is wrong); who it pays and above what; then yesterday's ledger. The
 * rules behind the numbers are in their tooltips (and DESIGN.md), not on the card.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function moneyBlock(business) {
  const town = app.town;
  let profitYesterday = null;
  for (const line of business.lines) {
    if (line.lastRound) {
      profitYesterday = (profitYesterday || 0) + (line.lastRound.profitT || 0);
    }
  }
  let yesterdayTile = ['—', 'profit yesterday'];
  if (profitYesterday != null) {
    yesterdayTile = [signedMoney(profitYesterday), 'profit yesterday'];
  }
  const moneyLeft = moneyToDrawOn(business);
  const held = business.inputStockValue || 0;
  const leftTitle = `${money(business.cash)} in cash and ${money(held)} of inputs held (at what they cost). It closes when this is gone and it has lost money ${daysText(SETTINGS.closing.lossDays)} running.`;
  const runningCost = runningCostPerDay(town, business);
  const profitTitle = `Costs about ${money(runningCost)} a day to run. ${propertyTaxText(business)}.`;
  let leftTone = '';
  if (moneyLeft <= 0) {
    leftTone = 'bad';
  }
  let profitTone = '';
  if ((business.profitEMA || 0) < 0) {
    profitTone = 'bad';
  }
  const numbers = [
    [`<span title="${leftTitle}">${money(moneyLeft)}</span>`, 'money left', leftTone],
    [`<span title="${profitTitle}">${signedMoney(business.profitEMA || 0)}</span>`, 'profit a day', profitTone],
    yesterdayTile,
  ];
  if ((business.profitEMA || 0) < 0 && moneyLeft > 0) {
    numbers.push([`about ${daysText(moneyLeft / -business.profitEMA)}`, 'days left at this rate', 'bad']);
  }
  const owner = business.owner === 'world' ? 'an outside company' : nameOf(business.owner);
  const dividends = SETTINGS.dividends;
  const payoutTitle = `It keeps ${dividends.reserveDays} days of running costs before paying out`;
  const payout = `<span title="${payoutTitle}">Pays its owner (${owner}) ${percentPrecise(dividends.sharePerDay)} a day of cash above ${money(business.reserve || 0)}.</span>`;
  return tiles(numbers) + whyLines(business) + facts([payout]) + '<h4 class="lh">Yesterday</h4>' + dayLedger(business);
}

/**
 * Why a business is struggling, in one or two lines with their figures (stage 3j), from causesOf: losing money first
 * (its biggest cost against its sales), then the main cause holding it back; nothing when it runs well.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML, or ''
 */
function whyLines(business) {
  const causes = causesNow(business).filter(function (found) {
    return found.severity !== 'opportunity' && found.cause !== 'openedToday';
  });
  const losing = causes.filter(found => found.cause === 'losingMoney');
  const others = causes.filter(found => found.cause !== 'losingMoney');
  const shown = losing.concat(others).slice(0, WHY_LINES_SHOWN);
  return shown.map(function (found) {
    let tone = 'var(--warn)';
    if (found.severity === 'block' || found.cause === 'losingMoney') {
      tone = 'var(--bad)';
    }
    return `<p class="status why" style="--tone:${tone}">${causeText(found)}</p>`;
  }).join('');
}

/**
 * The view of a business.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function renderBusiness(business) {
  const town = app.town;
  const entry = BUSINESS_TYPES[business.type];
  let owner = 'nobody';
  if (business.owner === 'world') {
    owner = '🌍 an outside company';
  } else if (business.owner) {
    owner = link(business.owner);
  }
  let openedRound = business.openedOnRound;
  if (openedRound == null) {
    openedRound = town.round - (business.age || 0);
  }
  let openText = 'closed';
  if (business.open) {
    openText = `open ${checkInsText(Math.max(0, town.round - openedRound))}`;
  }
  let header = `<h2><span class="em">${business.emoji}</span>${business.name} ${qualityChip(business.quality)}</h2>`;
  let openedWith = `opened with ${money(business.openingCost)}`;
  if (isTownOwned(business)) {
    owner = '🏛️ the town (a public utility)';
    openedWith = `built by the town for ${money(entry.cost || 0)}`;
  }
  header += `<p class="sub">${entry.label} · owned by ${owner} · ${openText} · ${openedWith}</p>`;
  header += builtLine(business);
  if (!business.open) {
    return header + statusPill(causesNow(business), business) + '<h3>Log</h3>' + decisionList(business);
  }
  return tabbedCard('business', header, [
    {
      key: 'overview',
      label: 'Overview',
      render: function () {
        return businessOverview(business);
      },
    },
    {
      key: 'people',
      label: 'Workers + Visitors',
      render: function () {
        return insideNowBlock(business.id) + lineSections(business, line => lineWorkers(line) + lineVisitors(line) + lineStatusFacts(line));
      },
    },
    {
      key: 'production',
      label: 'Production',
      render: function () {
        return gridFacts(business) + lineSections(business, lineProduction);
      },
    },
    {
      key: 'finances',
      label: 'Finances',
      render: function () {
        if (isTownOwned(business)) {
          return publicUtilityMoney(business) + lineSections(business, lineFinances);
        }
        return moneyBlock(business) + lineSections(business, lineFinances);
      },
    },
    {
      key: 'stock',
      label: 'Store',
      render: function () {
        return lineSections(business, lineStock);
      },
    },
  ]);
}

// ----- The street day --------------------------------------------------------------------------------------------------

// the most people the "Inside now" list names before "and N more"
const INSIDE_NAMES = 12;
// how many lines of why the Finances tab gives (stage 3j: "one or two lines")
const WHY_LINES_SHOWN = 2;

/**
 * Who is inside a building now, and why: how many for each reason, then their names (each a link to their card).
 *
 * @param {string} placeId - the building's id
 * @returns {string} the HTML
 */
function insideNowBlock(placeId) {
  const heading = `<h3>Inside now <small class="muted">${clockText(app.streetTime)} on the streets</small></h3>`;
  const inside = insidePlaceNow(placeId);
  if (!inside.length) {
    return heading + '<p class="facts">Nobody.</p>';
  }
  const byReason = new Map();
  for (const entry of inside) {
    const reason = stayText(entry.position.purpose);
    byReason.set(reason, (byReason.get(reason) || 0) + 1);
  }
  const counts = [...byReason].map(([reason, count]) => `<b>${count}</b> ${reason}`).join(' · ');
  const names = inside.slice(0, INSIDE_NAMES).map(function (entry) {
    return `<li>${link(entry.person.id)} <span class="muted">${stayText(entry.position.purpose)}</span></li>`;
  }).join('');
  let more = '';
  if (inside.length > INSIDE_NAMES) {
    more = `<p class="facts">and ${inside.length - INSIDE_NAMES} more</p>`;
  }
  return `${heading}<p class="facts">${counts}</p><ul class="dec">${names}</ul>${more}`;
}

/**
 * A place on the street as a link to its card, or "the road out".
 *
 * @param {string} placeId - a building's or gateway's id
 * @returns {string} the HTML
 */
function placeLink(placeId) {
  const node = app.town.byId[placeId];
  if (!node) {
    return placeName(placeId);
  }
  return link(placeId);
}

/**
 * What a stop is for, in a word or two, with how long they stay: "work, until 17:00", "lunch, until 12:45", "home".
 *
 * @param {Stop} stop - the stop
 * @returns {string} the text
 */
function stopPurposeText(stop) {
  const words = {
    work: 'work', breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner', groceries: 'groceries', coffee: 'a coffee',
    shopping: 'shopping', home: 'home for the night',
  };
  let what = words[stop.purpose] || stop.purpose;
  if (isRoadOut(app.town, stop.from)) {
    what = 'moves in';
  }
  if (stop.leaveAt == null) {
    return what;
  }
  return `${what}, until ${clockText(stop.leaveAt)}`;
}

/**
 * A person's stops today, one row each: when they get there, where (a link) and what for. The stop they are walking to
 * or at now is in bold; stops they have left are faded.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function stopsTable(person) {
  const stops = stopsToday(app.town, person.id);
  if (!stops.length) {
    return '<p class="facts">At home all day today.</p>';
  }
  const now = app.streetTime;
  const rows = stops.map(function (stop) {
    let state = '';
    if (stop.leaveAt != null && now >= stop.leaveAt) {
      state = 'done';
    } else if (now >= stop.setOffAt) {
      state = 'now';
    }
    let walk = `sets off ${clockText(stop.setOffAt)}, a ${minutesText(stop.minutes)} walk`;
    if (isRoadOut(app.town, stop.from)) {
      walk = `walks in from the road out at ${clockText(stop.setOffAt)}, ${minutesText(stop.minutes)}`;
    }
    return `<tr class="${state}"><td class="t" title="${walk}">${clockText(stop.arriveAt)}</td><td>${placeLink(stop.place)}</td><td class="muted">${stopPurposeText(stop)}</td></tr>`;
  }).join('');
  return `<table class="stops">${rows}</table>`;
}

/**
 * What a person is doing now, in a sentence, with links to the places.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function nowText(person) {
  const position = positionOfPerson(person);
  if (!position) {
    return 'Not on the streets yet.';
  }
  const doing = doingText(position, placeLink);
  return `${doing.charAt(0).toUpperCase()}${doing.slice(1)}.`;
}

/**
 * What holds someone up on the way, from the traffic engine (stage 5): driving, their car's speed and, when it is
 * stopped or slowed, its sentence saying why ("2nd in the queue for the all-way stop at 12,7 ..."); walking and waiting
 * to cross, the walker's sentence. '' when nothing holds them up, or they are indoors.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function onTheRoadText(person) {
  const position = positionOfPerson(person);
  if (!position || !position.moving) {
    return '';
  }
  const car = carOfPosition(position);
  if (car) {
    const description = car.description;
    let stopped = '';
    if (streetMinutesOf(description.stoppedFor) >= 1) {
      stopped = `, stopped for ${minutesText(streetMinutesOf(description.stoppedFor))}`;
    }
    const facts = `<p class="facts">In their car at <b>${description.speedKmh} km/h</b>${stopped}, on the road ${minutesText(streetMinutesOf(description.secondsOnRoad))}.</p>`;
    if (description.reason === 'cruising') {
      return facts;
    }
    return facts + `<p class="status why" style="--tone:var(--warn)">${description.detail}</p>`;
  }
  if (position.walkerId !== null) {
    const walker = describeWalker(engineOf(app.town), position.walkerId);
    if (walker && walker.detail !== 'Walking along the pavement.') {
      return `<p class="facts">${walker.detail}</p>`;
    }
  }
  return '';
}

// ----- People ----------------------------------------------------------------------------------------------------------

/**
 * A person's own wants over the last day (person.needsToday: units due and had, from averages over a day): each want,
 * how much, and whether it was met.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function personWants(person) {
  const town = app.town;
  const household = town.byId[person.household];
  if (!person.needsToday) {
    return '<p class="facts">Nothing yet: their household hasn’t taken stock.</p>';
  }
  let rows = ownWants(person).map(wantRow).join('');
  if (!rows) {
    rows = '<tr><td colspan="4" class="muted">No wants of their own over the last day.</td></tr>';
  }
  let shared = '';
  if (household) {
    shared = facts([`Home, power and water are shared with everyone living there: see ${link(household.id)}.`]);
  }
  return `<h3>Wants <small class="muted">over the last day · contentment ${percentText(person.contentmentToday ?? 1)}</small></h3><table class="ledger wants">${rows}</table>${shared}`;
}

/**
 * A person's own wants (bought in shops, possible for them now, with something wanted), scored over the last day.
 *
 * @param {Person} person - the person
 * @returns {Array<object>} rows of person.needsToday
 */
function ownWants(person) {
  return (person.needsToday || []).filter(want => want.buying === 'shop' && want.on && (want.amount > 1e-6 || want.rate > 1e-6));
}

/**
 * The view of a person: where they are going and why (or where they are), their stops today, their own wants, and a
 * toggle that keeps the map centred on them.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function renderPerson(person) {
  const town = app.town;
  const household = town.byId[person.household];
  const following = app.following === person.id;
  let followLabel = 'Follow';
  if (following) {
    followLabel = 'Following';
  }
  const follow = `<button class="follow" data-follow="${person.id}" aria-pressed="${following}" title="Keep the map centred on ${person.name}; panning the map stops it">${followLabel}</button>`;
  let work = `looking for work (for ${checkInsText(person.roundsLooking || 0)})`;
  let wageTile = ['—', 'out of work'];
  let commuteTile = ['—', 'commute'];
  if (person.job) {
    const line = town.byId[person.job];
    work = `${roleName(line)} at ${link(line.business.id)}`;
    wageTile = [money(line.wage), 'wage a day'];
    const commute = commuteMinutes(town, person);
    if (Number.isFinite(commute)) {
      commuteTile = [minutesText(commute), 'commute'];
    } else {
      commuteTile = ['—', 'can’t get to work'];
    }
  }
  let householdText = 'no household';
  if (household) {
    householdText = `household ${link(household.id)}`;
  }
  const header = `<h2><span class="em">🧍</span>${person.name} ${follow}</h2><p class="sub">${work} · ${householdText}</p>`;
  let wellbeingTone = 'bad';
  if ((person.wb ?? 1) >= 0.8) {
    wellbeingTone = 'good';
  } else if ((person.wb ?? 1) >= 0.6) {
    wellbeingTone = '';
  }
  const keyNumbers = tiles([
    [percentText(person.wb ?? 1), 'happiness', wellbeingTone],
    [percentText(person.contentmentToday ?? 1), 'contentment'],
    wageTile,
    commuteTile,
  ]);
  return tabbedCard('person', header, [
    {
      key: 'today',
      label: 'Today',
      render: function () {
        const now = `<p class="now-line"><span class="muted">${clockText(app.streetTime)}</span> ${nowText(person)}</p>`;
        return keyNumbers + now + onTheRoadText(person) + '<h3>Stops today</h3>' + stopsTable(person);
      },
    },
    {
      key: 'wants',
      label: 'Wants',
      render: function () {
        return personWants(person);
      },
    },
  ]);
}

/**
 * Each of a household's people and their stops today.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function householdStops(household) {
  const town = app.town;
  return membersOf(town, household).map(function (person) {
    return `<p class="stops-who"><b>${link(person.id)}</b> <span class="muted">· ${nowText(person)}</span></p>${stopsTable(person)}`;
  }).join('');
}

// ----- Households ------------------------------------------------------------------------------------------------------

// where a household's money goes: one segment per kind of spending
const SPEND_KINDS = [
  { key: 'rent', icon: '🏠', color: 'var(--c-rent)', test: category => category === 'shelter' },
  { key: 'shopping', icon: '🍲', color: 'var(--c-spend)', test: category => SHOP_GOODS.includes(category) },
  { key: 'bills', icon: '⚡', color: 'var(--c-fees)', test: category => isUtilityGood(category) },
  { key: 'upkeep', icon: '🔧', color: 'var(--c-supplies)', test: category => category === 'upkeep' || category === 'repairs' || category === 'construction' },
  { key: 'invested', icon: '🏗️', color: 'var(--c-dividends)', test: category => category === 'investment' || category === 'debts paid' },
];

/**
 * Where a household's money went yesterday: one bar, a segment per kind of spending (and what's left over).
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function moneyBar(household) {
  const heading = '<h3>Where the money went <small class="muted">yesterday</small></h3>';
  const payments = yesterdayPayments(household);
  if (!payments) {
    return `${heading}<p class="facts">${NO_WHOLE_DAY} Income averages ${money(household.incomeEMA || 0)} a day.</p>`;
  }
  /**
   * Adds up payments whose category passes a test.
   *
   * @param {Array<object>} list - payments
   * @param {function(string): boolean} test - given the category
   * @returns {number} $
   */
  function total(list, test) {
    let amount = 0;
    for (const payment of list) {
      if (test(payment.category)) {
        amount += payment.amount;
      }
    }
    return amount;
  }
  const earn = total(payments.moneyIn, category => ['wages', 'dividends', 'shelter'].includes(category));
  const parts = SPEND_KINDS.map(kind => ({ key: kind.key, icon: kind.icon, color: kind.color, value: total(payments.moneyOut, kind.test) }));
  let spent = 0;
  for (const part of parts) {
    spent += part.value;
  }
  const saved = Math.max(0, earn - spent);
  const whole = Math.max(earn, spent, 1e-9);
  const segments = parts.filter(part => part.value > 0.05);
  if (saved > 0.05) {
    segments.push({ key: 'left over', icon: '🏦', color: 'var(--good)', value: saved });
  }
  const bar = segments.map(part => `<span style="width:${part.value / whole * 100}%;background:${part.color}" title="${part.key}: ${money(part.value)}"></span>`).join('');
  const key = segments.map(part => `<span>${part.icon} <b>${money(part.value)}</b> ${part.key}</span>`).join('');
  let earnsText = `Earned ${money(earn)} yesterday (income averages ${money(household.incomeEMA || 0)} a day)`;
  if (spent > earn + 0.5) {
    earnsText += ` · spent ${money(spent - earn)} more than it earned`;
  }
  return `${heading}
    <div class="mbar">${bar}</div>
    <div class="capkey">${key}</div>
    <p class="facts">${earnsText}</p>`;
}

/**
 * An amount of a want: for a person's want, the units that fell due over the last day ("2 due", or "none due");
 * otherwise a day's or a week's.
 *
 * @param {object} want - the want, with per ('day' or 'week') and, for a person's want, its rate a day
 * @param {number} value - the amount
 * @returns {string} the text
 */
function wantAmount(want, value) {
  if (want.rate != null) {
    if (value < 0.005) {
      return 'none due';
    }
    return `${shortNumber(value)} due`;
  }
  if (want.per === 'week') {
    return `${shortNumber(value)} a week`;
  }
  return `${shortNumber(value)} a day`;
}

/**
 * Whether a row of wants was met (✓), partly met or not (✗), as a table cell's class and text.
 *
 * @param {object} want - a scored row (n, amount)
 * @returns {Array<string>} [class, text]
 */
function wantMark(want) {
  if (want.n >= want.amount * 0.95) {
    return ['ok', '✓'];
  }
  if (want.n > 1e-3) {
    return ['', `½ ${shortNumber(want.n)}`];
  }
  return ['no', '✗'];
}

/**
 * One table row for a want of one person: its name (hover: how its amount is worked out), amount, ✓/✗ and why not,
 * with its quality, since when and how strong it is.
 *
 * @param {object} want - a row of person.needsToday (scored over the last day)
 * @returns {string} the HTML
 */
function wantRow(want) {
  const need = NEED_BY_KEY[want.key];
  const notes = [];
  if (want.why) {
    notes.push(want.why);
  }
  if (want.n > 1e-3 && want.quality < 0.995) {
    notes.push(`${percentText(want.quality)} quality`);
  }
  if (need.unlock && want.unlocked != null && want.unlocked > 0) {
    notes.push(`since ${whenText(want.unlocked)}`);
  }
  if (need.unlock && want.strength < 0.999) {
    notes.push(`${percentText(want.strength)} strength (grows as they try it)`);
  }
  let markClass = 'muted';
  let mark = '–';
  if (want.amount > 1e-6) {
    [markClass, mark] = wantMark(want);
  }
  // the rate a day, where the last day's units due were well off it (units fall due whole, a few at a time)
  let rate = '';
  if (want.rate != null && Math.abs(want.rate - want.amount) > Math.max(0.3, 0.25 * want.rate)) {
    rate = ` <small class="muted" title="Wanted on average; it falls due in whole units, a few at a time through the day">(${shortNumber(want.rate)} a day on average)</small>`;
  }
  return `<tr><td title="${countsInWords(need)} · ${amountInWords(need)}">${need.icon || ''} ${want.label}</td><td>${wantAmount(want, want.amount)}${rate}</td><td class="${markClass}">${mark}</td><td class="muted">${notes.join(' · ')}</td></tr>`;
}

/**
 * The table rows for the home's needs over the last day (shelter, power, water: one amount for everyone living there).
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function homeNeedRows(household) {
  const town = app.town;
  const home = town.byId[household.home];
  return (household.needsToday || []).filter(entry => entry.buying !== 'shop').map(function (entry) {
    const need = NEED_BY_KEY[entry.key];
    let note = '';
    if (need.buying === 'home') {
      note = `a ${qualityName(home.quality)} home`;
      if (entry.n < 0.999) {
        note = 'couldn’t pay the rent';
      }
    } else if (entry.n < entry.amount * 0.95) {
      note = 'went short';
    } else {
      note = unitPriceText(need.goods[0], placePrice(town, need.goods[0], household.id));
    }
    let amount = `${shortNumber(entry.amount)} a day`;
    if (need.buying === 'utility') {
      amount = `${amountText(need.goods[0], entry.amount)} a day`;
    }
    const [markClass, mark] = wantMark(entry);
    return `<tr><td title="${amountInWords(need)}">${need.icon || ''} ${entry.label}</td><td>${amount}</td><td class="${markClass}">${mark}</td><td class="muted">${note}</td></tr>`;
  }).join('');
}

/**
 * What the household's people wanted over the last day, person by person, then the home's needs, then the wants not
 * yet possible and what they wait for.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML, or '' before it has taken stock
 */
function wantsBlock(household) {
  const town = app.town;
  if (!household.needsToday) {
    return '';
  }
  const members = membersOf(town, household);
  let rows = '';
  for (const person of members) {
    rows += `<tr><td colspan="4"><b>${link(person.id)}</b> <small class="muted">contentment ${percentText(person.contentmentToday ?? 1)}</small></td></tr>`;
    rows += ownWants(person).map(wantRow).join('');
  }
  rows += '<tr><td colspan="4"><b>Home</b> <small class="muted">shared by everyone living there</small></td></tr>';
  rows += homeNeedRows(household);

  const laterKeys = [];
  for (const person of members) {
    for (const want of person.needsToday || []) {
      if (want.buying === 'shop' && !want.on && NEED_BY_KEY[want.key].unlock && !laterKeys.includes(want.key)) {
        laterKeys.push(want.key);
      }
    }
  }
  // days lived here (since is a check-in's number)
  const daysHere = (town.round - household.since) / checkInsPerDay();
  const later = laterKeys.map(function (key) {
    const need = NEED_BY_KEY[key];
    const unlock = need.unlock;
    const daysLeft = unlock.afterDays - daysHere;
    const waits = [];
    if (daysLeft > 0) {
      waits.push(`after ${hoursText(daysLeft * 24)} more here`);
    }
    if ((household.incomeEMA || 0) < unlock.minIncome) {
      waits.push(`once earning ${money(unlock.minIncome)} a day`);
    }
    return `${need.label} (${waits.join(', ') || 'once the needs below are reliably met'})`;
  });
  let laterText = '';
  if (later.length) {
    laterText = `<p class="facts">Not yet: ${later.join(' · ')}</p>`;
  }
  return `<h3>Needs and wants <small class="muted">over the last day · contentment ${percentText(household.contentmentToday ?? 1)}</small></h3><table class="ledger wants">${rows}</table>${laterText}`;
}

/**
 * Who went without part of a must-meet want at the household's latest check-in, and why, in one sentence with the
 * check-in's hours.
 *
 * @param {Household} household - the household
 * @returns {string} the text, or '' if nobody did
 */
function wentWithoutText(household) {
  const town = app.town;
  const shopping = household.shopping;
  if (!shopping || !shopping.wentWithout || !shopping.wentWithout.length) {
    return '';
  }
  const parts = shopping.wentWithout.map(function (entry) {
    const person = town.byId[entry.person];
    const need = NEED_BY_KEY[entry.need];
    return `${person ? person.name : 'someone'} had ${shortNumber(entry.got)} of ${shortNumber(entry.amount)} ${need.unit ? plural(need.unit) : need.label.toLowerCase()} due (${entry.why})`;
  });
  return `Went without, ${latestCheckInHours(household)}: ${parts.join('; ')}.`;
}

/**
 * The hours of the check-in a household last shopped in, in words: "06:00–12:00 today", "18:00–24:00 yesterday".
 *
 * @param {Household} household - the household
 * @returns {string} the text
 */
function latestCheckInHours(household) {
  const town = app.town;
  const first = town.byId[household.members[0]];
  let round = town.round;
  if (first && first.wantsRound != null) {
    round = first.wantsRound;
  }
  let day = 'today';
  if (dayOfRound(round) < dayOfRound(town.round)) {
    day = 'yesterday';
  }
  return `${checkInHours(round)} ${day}`;
}

/**
 * The household's status sentence: an owner, looking for work (and the chance of leaving), doing well, or short of
 * something basic.
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores over the last day
 * @returns {Array<string>} [tone, text]
 */
function householdStatus(household, basics) {
  const town = app.town;
  const working = hasWork(town, household);
  const ownsSomething = town.nodes.some(function (node) {
    if (node.gone) {
      return false;
    }
    const ownsFirm = node.kind === 'firm' && node.open && node.owner === household.id;
    const letsHomes = node.kind === 'residence' && node.tenure === 'rent' && node.landlord === household.id;
    return ownsFirm || letsHomes;
  });
  if (!working && ownsSomething) {
    return ['good', 'An owner: lives off profits and rent, and won’t leave town for want of a job.'];
  }
  if (!working) {
    const openJobs = vacancies(town);
    let look = 'Looking for work: no open jobs.';
    if (openJobs.length) {
      look = `Looking for work: ${link(openJobs[0].business.id)} is hiring at ${priceText(openJobs[0].wage)}.`;
    }
    // check-ins out of work before it may leave (households.js maybeLeaveForWork)
    const leavingRules = SETTINGS.migration.leaving;
    const grace = Math.max(checkInsIn(leavingRules.graceHours) + 1 - (household.unempRounds || 0),
      checkInsIn(leavingRules.settleHours) - (town.round - household.since));
    // livingCost is a day's
    const savingsDays = wealth(household) / livingCost(household);
    // leaveChance is a check-in's chance: over a day's check-ins
    const chancePerDay = 1 - Math.pow(1 - leaveChance(household), checkInsPerDay());
    let leaving = `A ${percentPrecise(chancePerDay)} chance a day of leaving town`;
    if (grace > 0) {
      leaving = `Starts thinking of leaving town in ${checkInsText(grace)}`;
    }
    return ['bad', `${look} ${leaving} (savings cover ${daysText(savingsDays)} of living costs).`];
  }
  if (household.wb >= 0.8) {
    return ['good', 'Doing well.'];
  }
  if (basics.length) {
    let tone = 'bad';
    if (household.wb >= 0.6) {
      tone = 'warn';
    }
    const sorted = basics.slice().sort((a, b) => basicLevel(a) - basicLevel(b));
    const lowest = sorted[0];
    return [tone, `Short on ${NEED_BY_KEY[lowest.key].label.toLowerCase()} (${percentText(basicLevel(lowest))} met over the last day).`];
  }
  return ['good', ''];
}

/**
 * The bars for a household's basic needs over the last day: its home, what it eats (and where it last bought it), and
 * its bills.
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores over the last day
 * @returns {string} the HTML
 */
function basicNeedBars(household, basics) {
  const town = app.town;
  const home = town.byId[household.home];
  const shopping = household.shopping || {};
  let html = '';
  for (const entry of basics) {
    const need = NEED_BY_KEY[entry.key];
    const hadText = `${shortNumber(entry.n)} of ${shortNumber(entry.amount)} in the last day`;
    if (need.buying === 'home') {
      const unit = unitOf(town, household);
      let where = link(home.id);
      if (home.units.length > 1) {
        where = `${link(home.id)} ${unitName(home, unit).toLowerCase()}`;
      }
      let note = `${where}, ${qualityName(home.quality)}, ${priceText(unitRent(home, unit))} a day`;
      if (home.tenure === 'own') {
        note = `own house, ${qualityName(home.quality)}`;
      }
      html += needBar(goodIconWithMark('shelter', home.quality), need.label, basicLevel(entry), note);
    } else if (need.buying === 'shop') {
      const merged = {};
      for (const purchase of shopping.bought || []) {
        if (!need.goods.includes(purchase.good)) {
          continue;
        }
        const key = purchase.id + '|' + purchase.good + '|' + purchase.quality;
        if (!merged[key]) {
          merged[key] = { id: purchase.id, good: purchase.good, quality: purchase.quality, units: 0 };
        }
        merged[key].units += purchase.units;
      }
      const parts = Object.values(merged).filter(purchase => purchase.units > 0.05).map(function (purchase) {
        return `${shortNumber(purchase.units)} ${goodIconWithMark(purchase.good, purchase.quality)} ${partyLink(purchase.id)}`;
      });
      let lastBought = '';
      if (parts.length) {
        lastBought = ` · last bought ${parts.join(' + ')}`;
      }
      html += needBar(need.icon || '', need.label, basicLevel(entry), `${hadText}${lastBought}`);
    } else if (need.buying === 'utility') {
      const good = need.goods[0];
      let note = `had ${amountText(good, entry.n)} of ${amountText(good, entry.amount)} in the last day`;
      if (entry.n < entry.amount - 0.05) {
        note += ': it went short';
      }
      html += needBar(need.icon || goodIcon(good), need.label, basicLevel(entry), note, amountText(good, entry.n));
    }
  }
  return html;
}

/**
 * A household's people, one row each: their face for their wellbeing, name, job and wage (or looking for work), and
 * their commute; then how the household's trips feel.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function membersBlock(household) {
  const town = app.town;
  const rows = membersOf(town, household).map(function (person) {
    let work = `looking for work (for ${checkInsText(person.roundsLooking || 0)})`;
    if (person.job) {
      const line = town.byId[person.job];
      const commute = commuteMinutes(town, person);
      let commuteText = 'can’t get there';
      if (Number.isFinite(commute)) {
        commuteText = `${minutesText(commute)} commute`;
      }
      work = `${roleName(line)} at ${link(line.business.id)} · ${money(line.wage)} a day · ${commuteText}`;
    }
    return `<li><span class="face" title="happiness ${percentText(person.wb)}">${face(person.wb)}</span><span class="nm">${link(person.id)}</span><span class="muted">${work} · happiness ${percentText(person.wb)}</span></li>`;
  }).join('');
  const places = [];
  for (const id of Object.values(household.usedMost || {})) {
    if (id && town.byId[id] && !places.includes(id)) {
      places.push(id);
    }
  }
  const trips = places.map(function (id) {
    const minutes = tripMinutes(town, household, id);
    let text = 'can’t get there';
    if (Number.isFinite(minutes)) {
      text = minutesText(minutes);
    }
    return `${partyLink(id)} ${text}`;
  });
  const lines = [];
  if (trips.length) {
    lines.push(`Trips to: ${trips.join(' · ')}`);
  }
  if (household.travelFeel != null) {
    lines.push(`How trips feel: ${percentText(household.travelFeel)} (${percentPrecise(SETTINGS.travel.contentmentShare)} of contentment)`);
  }
  return `<ul class="people">${rows}</ul>` + facts(lines) + drivingBlock(household, places);
}

/**
 * How a household gets about (stage 5, owner 20 Dec 2026: no car to own, a drive preference instead): how many of its
 * longer trips it drives, in plain words, and what driving saves on its usual trips (to work and the places it uses
 * most), on clear roads: the walk and the drive, in minutes.
 *
 * @param {Household} household - the household
 * @param {Array<string>} places - the places it uses most
 * @returns {string} the HTML
 */
function drivingBlock(household, places) {
  const town = app.town;
  const inTen = Math.round(drivePreferenceOf(household) * 10);
  let leaning = `Drives about <b>${inTen} trips in 10</b> of the longer ones; short trips are mostly walked.`;
  if (inTen === 0) {
    leaning = 'Walks nearly everywhere: it hardly ever drives, even the longer trips.';
  } else if (inTen === 10) {
    leaning = 'Drives nearly every longer trip; short trips are mostly walked.';
  }
  const destinations = [];
  for (const person of membersOf(town, household)) {
    if (person.job && town.byId[person.job]) {
      const businessId = town.byId[person.job].business.id;
      if (!destinations.includes(businessId)) {
        destinations.push(businessId);
      }
    }
  }
  for (const id of places) {
    if (!destinations.includes(id)) {
      destinations.push(id);
    }
  }
  const rows = [];
  let walkTotal = 0;
  let driveTotal = 0;
  for (const id of destinations) {
    const walk = freeFlowMinutes(town, 'walk', household.id, id);
    const drive = freeFlowMinutes(town, 'drive', household.id, id);
    let walkText = 'no way on foot';
    if (Number.isFinite(walk)) {
      walkText = `${minutesText(walk)} on foot`;
    }
    let driveText = 'no way by road';
    if (Number.isFinite(drive)) {
      driveText = `${minutesText(drive)} by car`;
    }
    if (Number.isFinite(walk) && Number.isFinite(drive)) {
      walkTotal += walk;
      driveTotal += drive;
    }
    rows.push(`<tr><td>${partyLink(id)}</td><td class="num">${walkText}</td><td class="num">${driveText}</td></tr>`);
  }
  let html = `<h3>Getting about</h3><p class="facts">${leaning} The more often driving turns out quicker, the more it drives.</p>`;
  if (!rows.length) {
    return html;
  }
  let saves = 'Driving saves nothing on its usual trips on clear roads.';
  if (walkTotal - driveTotal >= 1) {
    saves = `Driving saves about <b>${minutesText((walkTotal - driveTotal) / Math.max(1, rows.length))}</b> a trip on its usual trips, on clear roads:`;
  }
  return html + `<p class="facts">${saves}</p><table class="ledger">${rows.join('')}</table>`;
}

/**
 * The view of a household.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function renderHousehold(household) {
  const town = app.town;
  const home = town.byId[household.home];
  const members = membersOf(town, household);
  const workers = members.filter(person => person.job);
  const scored = household.needsToday || [];
  const basics = scored.filter(entry => entry.feeds === 'basic');
  const owns = town.nodes.filter(function (node) {
    return isVisible(node) && node !== home && (node.owner === household.id || node.landlord === household.id);
  });
  let who = 'A single adult';
  if (members.length === 2) {
    who = 'A couple';
  }
  let work = `nobody working for ${checkInsText(household.unempRounds || 0)}`;
  if (workers.length === members.length) {
    work = 'all working';
  } else if (workers.length) {
    work = `${workers.length} of ${members.length} working`;
  }
  let living;
  if (!home) {
    living = 'no home';
  } else if (home.tenure === 'own') {
    living = `owns ${[home, ...owns].map(node => link(node.id)).join(', ')}`;
  } else {
    living = `rents in ${link(home.id)}`;
    if (home.units.length > 1) {
      living = `rents ${unitName(home, unitOf(town, household)).toLowerCase()} in ${link(home.id)}`;
    }
    if (owns.length) {
      living += ` · owns ${owns.map(node => link(node.id)).join(', ')}`;
    }
  }
  const header = `<h2>${household.name}</h2><p class="sub">${who}, ${work} · ${living}</p>`;
  let wellbeingTone = 'bad';
  if (household.wb >= 0.8) {
    wellbeingTone = 'good';
  } else if (household.wb >= 0.6) {
    wellbeingTone = '';
  }
  const contentment = household.contentment ?? 1;
  let contentmentTone = 'bad';
  if (contentment >= 0.7) {
    contentmentTone = 'good';
  } else if (contentment >= 0.4) {
    contentmentTone = '';
  }
  let wageTile = ['—', 'out of work'];
  if (workers.length) {
    wageTile = [money(householdWages(town, household)), 'wages a day'];
  }
  let savingsLabel = 'cash and savings';
  if (household.bank > 1) {
    savingsLabel = `incl. ${money(household.bank)} in bank`;
  }
  const keyNumbers = tiles([
    [percentText(household.wb), 'happiness', wellbeingTone],
    [percentText(contentment), 'contentment', contentmentTone],
    wageTile,
    [money(wealth(household)), savingsLabel],
  ]);
  const [tone, text] = householdStatus(household, basics);
  return tabbedCard('household', header, [
    {
      key: 'overview',
      label: 'Overview',
      render: function () {
        const decisions = decisionList(household, 6) || '<p class="facts">None yet.</p>';
        return keyNumbers + causeList(householdCausesNow(household)) + statusLine(tone, text) + facts([wentWithoutText(household)]) + basicNeedBars(household, basics) + '<h3>Recent decisions</h3>' + decisions;
      },
    },
    {
      key: 'people',
      label: 'People',
      render: function () {
        return membersBlock(household);
      },
    },
    {
      key: 'today',
      label: 'Today',
      render: function () {
        return `<h3>Stops today <small class="muted">${clockText(app.streetTime)} on the streets</small></h3>` + householdStops(household);
      },
    },
    {
      key: 'wants',
      label: 'Needs & wants',
      render: function () {
        return wantsBlock(household) || '<p class="facts">Nothing yet: it hasn’t taken stock.</p>';
      },
    },
    {
      key: 'money',
      label: 'Money',
      render: function () {
        return moneyBar(household) + '<h4 class="lh">Yesterday</h4>' + dayLedger(household);
      },
    },
  ]);
}

// ----- Homes -----------------------------------------------------------------------------------------------------------
// A home building is built to a quality and keeps one condition: paid upkeep keeps it there, unpaid upkeep wears it
// down, and below thresholds the whole building drops a quality.

/**
 * A number of flats in words: "1 flat", "4 flats".
 *
 * @param {number} count - how many
 * @returns {string} the text
 */
function flatsText(count) {
  if (count === 1) {
    return '1 flat';
  }
  return `${count} flats`;
}

/**
 * The home's status sentence: its upkeep paid or not, how far until it drops a quality, and its repair.
 *
 * @param {Home} home - the home building
 * @returns {Array<string>} [tone, text]
 */
function homeStatus(home) {
  const parts = [];
  let tone = 'good';
  if (home.upkeepPaid === false) {
    tone = 'bad';
    parts.push('Its upkeep went unpaid the last time it took stock, so it is wearing down');
    const next = HOMES.qualityDrops.filter(threshold => home.condition >= threshold - 1e-12).sort((a, b) => b - a)[0];
    if (next != null && qualityIndex(home.quality) > 0) {
      const days = (home.condition - next) / SETTINGS.homes.decayPerDay;
      parts.push(`it drops a quality in about ${hoursText(Math.max(hoursPerCheckIn(), days * 24))} at this rate`);
    }
  } else if (home.upkeepPaid) {
    parts.push('Upkeep paid');
  }
  if (qualityIndex(home.quality) < qualityIndex(home.built)) {
    tone = 'bad';
    parts.push(`run down from ${qualityName(home.built)} to ${qualityName(home.quality)}`);
  }
  if (home.repairWhy) {
    parts.push(home.repairWhy);
  }
  return [tone, parts.join('; ') + (parts.length ? '.' : '')];
}

/**
 * A home's residents, unit by unit: who lives in each, or empty.
 *
 * @param {Home} home - the home building
 * @returns {string} the HTML
 */
function unitsBlock(home) {
  const town = app.town;
  const rows = home.units.map(function (unit) {
    const resident = residentOf(town, home, unit);
    let who = '<span class="muted">empty</span>';
    if (resident) {
      who = link(resident.id);
    }
    let rent = '';
    if (home.tenure === 'rent') {
      rent = ` · ${priceText(unitRent(home, unit))} a day`;
    }
    return `<tr><td>${unitName(home, unit)}</td><td>${unit.bedrooms} bedroom${unit.bedrooms === 1 ? '' : 's'}${rent}</td><td>${who}</td></tr>`;
  });
  return `<table class="ledger">${rows.join('')}</table>`;
}

/**
 * What a home costs to keep and to live in: its upkeep and repair, and each kind of unit's rent, power and water and
 * cost a day with bills.
 *
 * @param {Home} home - the home building
 * @returns {string} the HTML
 */
function homeCostBlock(home) {
  const town = app.town;
  const lines = [
    `Upkeep ${priceText(buildingUpkeep(home))} a day for the building (by the quality it was built to, ${qualityName(home.built)})`,
    propertyTaxText(home),
    `A repair back to 100% would cost ${money(repairCost(home))} now`,
  ];
  if (home.landlord === 'world') {
    lines.push(`Its owner from out of town has ${money(home.balance || 0)} of what it earned to spend on it (rent collected less upkeep and repairs)`);
  }
  const seen = new Set();
  for (const unit of home.units) {
    if (seen.has(unit.kind)) {
      continue;
    }
    seen.add(unit.kind);
    const uses = homeAmounts(home, unit);
    const useText = Object.keys(uses).map(key => `${shortNumber(uses[key])} ${NEED_BY_KEY[key].icon || key}`).join(' + ');
    let who = 'The home';
    if (home.units.length > 1) {
      who = `A ${unit.bedrooms}-bedroom flat`;
    }
    let rent = '';
    if (home.tenure === 'rent') {
      rent = `rent ${priceText(unitRent(home, unit))}, `;
    }
    lines.push(`${who}: ${rent}uses ${useText} a day; ${priceText(homeCostARound(town, home, unit))} a day with bills`);
  }
  if (home.tenure === 'rent') {
    lines.push(`Rent collected ${money(home.revEMA || 0)} a day − upkeep ${money(buildingUpkeep(home))} a day: ${signedMoney(home.profitEMA || 0)} a day to its owner (recent averages)`);
    if (home.priceWhy) {
      lines.push(`Rent: ${home.priceWhy.toLowerCase()}`);
    }
  }
  return facts(lines);
}

/**
 * The view of a home building.
 *
 * @param {Home} home - the home building
 * @returns {string} the HTML
 */
function renderHome(home) {
  const town = app.town;
  const occupants = residentsOf(town, home);
  let demolishButton = '';
  if (!home.gone) {
    demolishButton = `<p class="debug"><button data-dbg="demolish" data-id="${home.id}">Debug: demolish (residents move or leave at once)</button></p>`;
  }
  let belowText = '';
  if (qualityIndex(home.quality) < qualityIndex(home.built)) {
    belowText = ' <small class="bad-text">▾ run down</small>';
  }
  let header = `<h2><span class="em">${home.emoji}</span>${home.name} ${qualityChip(home.quality)}${belowText}</h2>`;
  let landlord = 'nobody';
  if (home.landlord === 'world') {
    landlord = '🌍 an owner from out of town';
  } else if (home.landlord) {
    landlord = link(home.landlord);
  }
  const kinds = homeKindsText(HOME_TYPES[home.homeType]);
  if (home.tenure === 'own') {
    header += `<p class="sub">${kinds} · lived in by its owner</p>`;
  } else {
    header += `<p class="sub">${kinds} · owned by ${landlord}</p>`;
  }
  header += builtLine(home);
  let conditionTone = '';
  if (qualityIndex(home.quality) < qualityIndex(home.built)) {
    conditionTone = 'bad';
  }
  const conditionTile = [percentText(home.condition), `condition · built ${qualityName(home.built)}`, conditionTone];
  let keyNumbers;
  if (home.tenure === 'own') {
    keyNumbers = tiles([
      conditionTile,
      [priceText(buildingUpkeep(home)), 'upkeep a day'],
    ]);
  } else {
    keyNumbers = tiles([
      [priceText(home.price || 0), 'rent a day'],
      [`${occupants.length}/${home.cap}`, 'occupied'],
      conditionTile,
      [signedMoney(home.profitEMA || 0), 'a day to its owner'],
    ]);
  }
  let occupancyText = '';
  if (home.tenure === 'rent') {
    occupancyText = 'Empty.';
    if (occupants.length >= home.cap) {
      occupancyText = 'Full.';
      if (isSoldOut(home)) {
        occupancyText = 'Full, with people wanting in, so raising the rent.';
      }
    } else if (occupants.length) {
      occupancyText = `${flatsText(home.cap - occupants.length)} empty.`;
    }
  }
  const [tone, text] = homeStatus(home);
  return tabbedCard('home', header, [
    {
      key: 'overview',
      label: 'Overview',
      render: function () {
        return keyNumbers + causeList(causesNow(home)) + statusLine(tone, `${occupancyText} ${text}`.trim()) + gridFacts(home) + (decisionList(home) || '<p class="facts">No decisions yet.</p>');
      },
    },
    {
      key: 'residents',
      label: 'Residents',
      render: function () {
        return unitsBlock(home) + demolishButton;
      },
    },
    {
      key: 'costs',
      label: 'Costs',
      render: function () {
        return homeCostBlock(home);
      },
    },
  ]);
}

// ----- Transformers ----------------------------------------------------------------------------------------------------
// A transformer is the town's link to the outside power grid (stage 3c, engine economy/grid.js): the town owns it, it
// brings power in (and lets the town's surplus out) up to its capacity a day, and later ones need operators, town jobs
// paid from the fund.

/**
 * Power units a day as kW, in words: "4.2 kW" (grid-report.js).
 *
 * @param {number} unitsADay - power units a day
 * @returns {string} the text
 */
function kw(unitsAnHour) {
  return rateText('power', hourlyRate('power', unitsAnHour));
}

/**
 * A transformer's status sentence: what it brings now and why, when that's less than its capacity.
 *
 * @param {object} transformer - the transformer node
 * @returns {Array<string>} [tone, text]
 */
function transformerStatus(transformer) {
  const town = app.town;
  const bringing = transformerCapacity(town, transformer);
  if (bringing <= 0) {
    const causes = causesNow(transformer);
    if (causes.length) {
      return ['bad', causeText(causes[0]) + '.'];
    }
    return ['bad', 'Brings no power now.'];
  }
  if (bringing < transformer.capacity - 1e-9) {
    const staffed = staffOf(town, transformer.lines[0]).length;
    return ['warn', `Brings ${kw(bringing)} of its ${kw(transformer.capacity)}: ${staffed} of its ${transformer.jobs} operators are at work, and it brings that share of its capacity.`];
  }
  let staffText = 'no staff needed';
  if (transformer.jobs === 1) {
    staffText = 'its operator at work';
  } else if (transformer.jobs) {
    staffText = `all ${transformer.jobs} of its operators at work`;
  }
  return ['good', `Brings up to ${kw(transformer.capacity)} from outside; ${staffText}.`];
}

/**
 * A transformer's operators: who they are (each a link) and their wage, or the open jobs.
 *
 * @param {object} transformer - the transformer node
 * @returns {string} the HTML, or '' for one that needs no staff
 */
function operatorsBlock(transformer) {
  if (!transformer.jobs || !transformer.lines.length) {
    return '';
  }
  const town = app.town;
  const line = transformer.lines[0];
  const staff = staffOf(town, line);
  const lines = [];
  if (staff.length) {
    lines.push(`At work: ${staff.map(person => link(person.id)).join(', ')}.`);
  }
  const open = transformer.jobs - staff.length;
  if (open > 0) {
    lines.push(`${open} job${open === 1 ? '' : 's'} open at ${money(line.wage)} a day.`);
  }
  lines.push(`Operators are town jobs: their wage, ${money(line.wage)} a day each, is paid from the town fund.`);
  return `<h3>Operators <small class="muted">${staff.length} of ${transformer.jobs}</small></h3>` + facts(lines);
}

/**
 * A transformer's grid, as its card shows it: what it brought in (and let out) in the last hour of its kW, the grid it
 * is on and what that grid supplied, and how the grid shares power out.
 *
 * @param {object} transformer - the transformer node
 * @returns {string} the HTML
 */
function transformerGridFacts(transformer) {
  const town = app.town;
  const report = gridReport(town);
  const lines = [transformerUseLine(town, transformer), buildingGridLine(town, transformer, report)];
  lines.push('Every hour its grid takes the cheapest offers first; when it is short, everyone on it gets the same share of what they asked for.');
  return facts(lines);
}

/**
 * The view of a transformer: its tier, its capacity and what it brings now, its operators, its upkeep, and the town's
 * grid today.
 *
 * @param {object} transformer - the transformer node
 * @returns {string} the HTML
 */
function renderTransformer(transformer) {
  const town = app.town;
  const bringing = transformerCapacity(town, transformer);
  let tierText = 'the town’s first';
  if (transformer.tier !== 1) {
    tierText = `the town’s number ${transformer.tier}`;
  }
  let header = `<h2><span class="em">${transformer.emoji}</span>${transformer.name}</h2>`;
  header += `<p class="sub">The link to the outside power grid · ${tierText} · owned by the town</p>`;
  header += builtLine(transformer);
  let bringingTone = 'good';
  if (bringing <= 0) {
    bringingTone = 'bad';
  } else if (bringing < transformer.capacity - 1e-9) {
    bringingTone = 'warn';
  }
  let operatorsTile = ['none', 'staff needed'];
  if (transformer.jobs) {
    const line = transformer.lines[0];
    const staffed = staffOf(town, line).length;
    const wanted = line.wanted || transformer.jobs;
    let tone = '';
    if (staffed < wanted) {
      tone = 'bad';
    }
    operatorsTile = [staffCountText(staffed, wanted, transformer.jobs), 'operators', tone];
  }
  const keyNumbers = tiles([
    [rateText('power', flowRate('power', transformer.lastHourImported || 0)), `brought in the last hour, of ${kw(bringing)} it can now`, bringingTone],
    [kw(transformer.capacity), 'at most'],
    operatorsTile,
    [priceText(transformer.upkeep), 'upkeep a day'],
  ]);
  const [tone, text] = transformerStatus(transformer);
  const upkeep = `Upkeep ${priceText(transformer.upkeep)} a day, paid from the town fund to the outside world. Taking it down costs nothing, and takes its capacity away.`;
  const decisions = decisionList(transformer) || '<p class="facts">None yet.</p>';
  return header + keyNumbers + statusLine(tone, text) + operatorsBlock(transformer) + '<h3>Its grid</h3>' + transformerGridFacts(transformer) + facts([upkeep]) + '<h3>Recent decisions</h3>' + decisions;
}

// ----- The outside world -----------------------------------------------------------------------------------------------

/**
 * The view of the outside world: what the town traded with it yesterday, through its gateways (from every node's
 * totals for yesterday with the outside world).
 *
 * @param {Outside} world - the outside world
 * @returns {string} the HTML
 */
function renderWorldNode(world) {
  const town = app.town;
  // from the outside world's side: what town nodes paid it (its money in) and what it paid them (its money out)
  const moneyIn = [];
  const moneyOut = [];
  let anyDay = false;
  for (const node of town.nodes) {
    if (node === world) {
      continue;
    }
    const payments = yesterdayPayments(node);
    if (!payments) {
      continue;
    }
    anyDay = true;
    for (const payment of payments.moneyOut) {
      if (payment.other === world.id) {
        moneyIn.push(payment);
      }
    }
    for (const payment of payments.moneyIn) {
      if (payment.other === world.id) {
        moneyOut.push(payment);
      }
    }
  }
  /**
   * Adds up payments whose category passes a test.
   *
   * @param {Array<object>} list - payments
   * @param {function(string): boolean} test - given the category
   * @returns {number} $
   */
  function total(list, test) {
    let amount = 0;
    for (const payment of list) {
      if (test(payment.category)) {
        amount += payment.amount;
      }
    }
    return amount;
  }
  const exports = total(moneyOut, category => Boolean(GOODS[category]) && !isUtilityGood(category));
  const imports = total(moneyIn, category => Boolean(GOODS[category]) && !isUtilityGood(category));
  const network = total(moneyIn, category => isUtilityGood(category));
  const haulage = total(moneyIn, category => category === 'haulage');
  const leaks = total(moneyIn, category => ['dividends', 'shelter', 'savings', 'upkeep', 'repairs'].includes(category));
  let html = '<h2><span class="em">🌍</span>Outside world</h2><p class="sub">Trades with the town’s businesses through its gateways; households buy only in town</p>';
  const gateways = town.gateways.map(gateway => `${gateway.name}: ${shortNumber(gateway.spacesUsed / WORLD.truckSpaces)} truckloads today`);
  if (!anyDay) {
    return html + facts([NO_WHOLE_DAY, ...gateways, 'Today’s import and export price of every good is under Menu → History and prices.']);
  }
  html += tiles([
    [money(exports), 'town exported yesterday'],
    [money(imports), 'town imported'],
    [money(network), 'power and water from the network'],
    [money(haulage), 'local haulage'],
  ]);
  html += facts([
    ...gateways,
    `Out of town yesterday: profits, rent, upkeep and savings ${money(leaks)}.`,
    'Today’s import and export price of every good is under Menu → History and prices.',
  ]);
  return html;
}

// ----- Trucks ----------------------------------------------------------------------------------------------------------

/**
 * The card of a truck on the road (stage 5): where it is going and from where (links to the businesses), its loads
 * (good, units, from → to, how long each has been on the way), its speed and, when it is stopped or slowed, the
 * sentence saying why. The goods and their payment change hands when it arrives.
 *
 * @param {{vehicleId: number}} node - the truck's stand-in (traffic-view.js truckNode)
 * @returns {string} the HTML
 */
function renderTruck(node) {
  const header = '<h2><span class="em">🚚</span>Truck</h2>';
  const found = vehicleFacts(node.vehicleId);
  if (!found || !found.record || found.record.kind !== 'truck') {
    return header + '<p class="facts">It has got where it was going: its goods, and their payment, changed hands when it arrived.</p>';
  }
  const record = found.record;
  const description = found.description;
  const loads = loadsOnTruck(record);
  let sub = `From ${placeLink(record.from)} to ${placeLink(record.to)}`;
  if (record.leg === 'back') {
    sub = `Empty, going back from ${placeLink(record.from)} to ${placeLink(record.to)}`;
  }
  let stopped = '';
  if (streetMinutesOf(description.stoppedFor) >= 1) {
    stopped = ` (stopped for ${minutesText(streetMinutesOf(description.stoppedFor))})`;
  }
  let oldest = 0;
  for (const load of loads) {
    oldest = Math.max(oldest, minutesOnTheWay(load));
  }
  const numbers = [
    [`${description.speedKmh} km/h`, 'now'],
    [minutesText(streetMinutesOf(description.secondsOnRoad)), 'on the road'],
  ];
  if (loads.length) {
    numbers.push([minutesText(oldest), 'since ordered']);
  }
  let html = `${header}<p class="sub">${sub}</p>` + tiles(numbers);
  let tone = 'var(--good)';
  if (description.reason !== 'cruising') {
    tone = 'var(--warn)';
  }
  html += `<p class="status why" style="--tone:${tone}">${description.detail}${stopped}</p>`;
  if (loads.length) {
    const rows = loads.map(function (load) {
      return `<tr><td>${goodIcon(load.good)} ${loadWords(load)}</td><td>${placeLink(load.from)} → ${placeLink(load.to)}</td><td class="num">${minutesText(minutesOnTheWay(load))}</td></tr>`;
    }).join('');
    html += `<h3>Its loads</h3><table class="ledger">${rows}</table>`;
    html += '<p class="facts">The goods, and their payment, change hands when it arrives.</p>';
  }
  return html;
}

/**
 * The view for any node.
 *
 * @param {object} node - a business, household, person, home, transformer, truck or the outside world
 * @returns {string} the HTML
 */
export function inspectorHtml(node) {
  if (node.kind === 'person') {
    return renderPerson(node);
  }
  if (node.kind === 'household') {
    return renderHousehold(node);
  }
  if (node.kind === 'firm') {
    return renderBusiness(node);
  }
  if (node.kind === 'residence') {
    return renderHome(node);
  }
  if (node.kind === 'civic') {
    return renderTransformer(node);
  }
  if (node.kind === 'truck') {
    return renderTruck(node);
  }
  return renderWorldNode(node);
}

/**
 * Wires up a freshly drawn view: the tabs choose a section, links select their node, "Earlier" remembers whether it's
 * open, Follow keeps the map centred on a person (or stops), and the debug buttons run their action.
 *
 * @param {HTMLElement} container - the element holding the view
 * @param {function(): void} redraw - draws the view again (after a debug action)
 * @param {function(): void} afterAction - called after a debug action (to refresh the log and controls)
 * @returns {void}
 */
export function bindInspector(container, redraw, afterAction) {
  bindTabs(container, redraw);
  for (const button of container.querySelectorAll('[data-cause-show]')) {
    button.addEventListener('click', function () {
      showPlace(causePlace(app.town.byId[button.dataset.building], button.dataset.causeShow));
    });
  }
  for (const button of container.querySelectorAll('.lnk')) {
    button.addEventListener('click', function () {
      selectById(button.dataset.id);
    });
  }
  const follow = container.querySelector('button.follow');
  if (follow) {
    follow.addEventListener('click', function () {
      if (app.following === follow.dataset.follow) {
        app.following = null;
      } else {
        app.following = follow.dataset.follow;
      }
      redraw();
    });
  }
  const earlier = container.querySelector('details.earlier');
  if (earlier) {
    earlier.addEventListener('toggle', function () {
      earlierOpen = earlier.open;
    });
  }
  for (const button of container.querySelectorAll('[data-water-mode]')) {
    button.addEventListener('click', function () {
      setTownPriceMode(app.town, button.dataset.priceGood, button.dataset.waterMode);
      afterAction();
      redraw();
    });
  }
  const priceBox = container.querySelector('[data-town-price]');
  if (priceBox) {
    priceBox.addEventListener('change', function () {
      const price = Number(priceBox.value);
      if (priceBox.value !== '' && price > 0) {
        setTownPrice(app.town, priceBox.dataset.townPrice, Math.round(price * 100) / 100);
        afterAction();
      }
      redraw();
    });
  }
  for (const button of container.querySelectorAll('[data-dbg]')) {
    button.addEventListener('click', function () {
      if (button.dataset.quality) {
        actions[button.dataset.dbg](app.town, button.dataset.id, button.dataset.quality);
      } else {
        actions[button.dataset.dbg](app.town, button.dataset.id);
      }
      afterAction();
      redraw();
    });
  }
}
