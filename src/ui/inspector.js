// inspector.js: The inspector's views, as HTML: a business (its money, then one block per production line), a
// household (and its people), a home and the outside world. Every view has the same shape: name → one subtitle line →
// tabs (tabs.js), the first an Overview of key numbers → one status sentence → recent decisions, the others the
// details. A view with only one natural section (a closed business, the outside world) has no tabs. The floating card
// (card.js) shows them.
//
// The economy counts rounds: each business, home and household is reviewed once a round, so the views show the last
// round's figures (a line's lastRound, a household's last shopping) and what is on sale or in stock now.

import {
  BUSINESS_TYPES, GOODS, HOMES, HOME_TYPES, NEED_BY_KEY, ROLES, SETTINGS, SHOP_GOODS, WORLD, actions, affordableWage,
  amountInWords, basicLevel, buildingUpkeep, closingChance, commuteMinutes, countsInWords, currentStock, educationLabel,
  expectedSales, exportPrice, freeHomes, hasWork, homeAmounts, homeCostARound, householdWages, households,
  isExporter, isStorable, isUtilityGood, leaveChance, linesMaking, listByQuality, livingCost, maxWorkersOf,
  membersOf, outOfWorkCount, productOf, qualityIndex, recipeOf, repairCost, residentOf, residentsOf, staffOf,
  staffSpeed, storageCap, tripMinutes, unitName, unitOf, unitRent, unitsOnSale, vacancies, wealth,
} from '../engine/index.js';
import { app } from './state.js';
import {
  face, facts, goodIcon, goodIconWithMark, goodName, link, minutesText, money, nameOf, needBar,
  percentPrecise, percentText, plural, priceText, qualityChip, qualityName, shareColor, shortNumber, signedMoney,
  statusLine, tiles, unitsOf,
} from './format.js';
import { isVisible } from './relations.js';
import { selectById } from './selection.js';
import { bindTabs, tabbedCard } from './tabs.js';

// whether the "Earlier" decisions are open, kept across redraws
let earlierOpen = false;

// ----- Shared pieces ---------------------------------------------------------------------------------------------------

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
    let rounds = `${row.first}–${row.round}`;
    if (row.first === row.round) {
      rounds = String(row.round);
    }
    let text = row.text.replace(/: (charging|raising|lowering)[^:]*cost plus (its )?markup$/i, '');
    if (row.price && row.count > 1) {
      text = `Price $${row.from} → $${row.price} a ${row.unit} (${row.count} changes)`;
    }
    return `<li><span class="d">Round ${rounds}</span> ${text}</li>`;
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
 * A node's payments in the last whole round (or the round so far, before one has finished), from the town's record of
 * payments: money in and out by category and other party.
 *
 * @param {object} node - any node (a business's lines' payments count as its own)
 * @returns {{moneyIn: Array<object>, moneyOut: Array<object>}} each payment as {category, other, amount}, merged by
 *   category and other party
 */
function lastRoundPayments(node) {
  const town = app.town;
  let transfers = town.lastRoundTransfers;
  if (!transfers || !transfers.length) {
    transfers = town.transfers || [];
  }
  const ids = new Set([node.id]);
  for (const line of node.lines || []) {
    ids.add(line.id);
  }
  const moneyIn = new Map();
  const moneyOut = new Map();
  for (const transfer of transfers) {
    const fromHere = ids.has(transfer.from);
    const toHere = ids.has(transfer.to);
    if (fromHere && toHere) {
      continue;
    }
    if (toHere) {
      const key = transfer.cat + '|' + transfer.from;
      moneyIn.set(key, (moneyIn.get(key) || 0) + transfer.amt);
    } else if (fromHere) {
      const key = transfer.cat + '|' + transfer.to;
      moneyOut.set(key, (moneyOut.get(key) || 0) + transfer.amt);
    }
  }
  /**
   * The merged payments as a list.
   *
   * @param {Map<string, number>} merged - $ by 'category|other'
   * @returns {Array<{category: string, other: string, amount: number}>} the payments, biggest first
   */
  function listOf(merged) {
    const list = [];
    for (const [key, amount] of merged) {
      const [category, other] = key.split('|');
      list.push({ category, other, amount });
    }
    list.sort((a, b) => b.amount - a.amount);
    return list;
  }
  return { moneyIn: listOf(moneyIn), moneyOut: listOf(moneyOut) };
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
 * A ledger of a node's last round: every payment in and out, by category and other party, and the net.
 *
 * @param {object} node - any node
 * @returns {string} the HTML
 */
function roundLedger(node) {
  const payments = lastRoundPayments(node);
  const rows = [];
  for (const payment of payments.moneyIn) {
    if (payment.amount < 0.005) {
      continue;
    }
    rows.push(`<tr><td>${payment.category}</td><td>${partyLink(payment.other)}</td><td class="num"><span style="color:var(--good)">+${money(payment.amount)}</span></td></tr>`);
  }
  for (const payment of payments.moneyOut) {
    if (payment.amount < 0.005) {
      continue;
    }
    rows.push(`<tr><td>${payment.category}</td><td>${partyLink(payment.other)}</td><td class="num">−${money(payment.amount)}</td></tr>`);
  }
  let net = 0;
  for (const payment of payments.moneyIn) {
    net += payment.amount;
  }
  for (const payment of payments.moneyOut) {
    net -= payment.amount;
  }
  if (!rows.length) {
    return '<p class="facts">No payments in the last round.</p>';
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

/**
 * A number of rounds in words: "1 round", "3 rounds".
 *
 * @param {number} count - rounds
 * @returns {string} the text
 */
function roundsText(count) {
  if (count === 1) {
    return '1 round';
  }
  return `${count} rounds`;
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
// status and the decision log. Workers + Visitors: each line's staff and its customers last round. Production: each
// line's recipe, efficiency, capacity and what it made and sold. Finances: its money and each line's price and cost.
// Store: what each line holds of its output and inputs.

/**
 * A business's lines as they were over the last round (line.lastRound, kept at its review) over the line itself, so a
 * view of "the last round" reads the round that has just closed. A line with no closed round yet is itself.
 *
 * @param {ProductionLine} line - the production line
 * @returns {ProductionLine} a read-only view of it as of its last round
 */
function lastRoundOf(line) {
  if (!line.lastRound) {
    return line;
  }
  return Object.assign(Object.create(line), line.lastRound);
}

/**
 * The business's status sentence: closed and why, or what it makes or loses a round, and, in debt, its chance of
 * closing.
 *
 * @param {Business} business - the business
 * @returns {Array<string>} [tone, text]: tone is 'good' or 'bad'
 */
function businessStatus(business) {
  const town = app.town;
  if (!business.open) {
    const closed = business.decisions.find(decision => /^Closed/.test(decision.text)) || {};
    let when = '';
    if (closed.round != null) {
      when = `Round ${closed.round}: `;
    }
    return ['bad', `${when}${closed.text || 'Closed'}.`];
  }
  let tone = 'good';
  let text = `Making ${money(business.profitEMA || 0)} a round`;
  if (business.profitEMA < 0) {
    tone = 'bad';
    text = `Losing ${money(-business.profitEMA)} a round`;
  }
  text += ' (recent average)';
  if (business.cash < 0) {
    tone = 'bad';
    text += `; ${money(-business.cash)} in debt, so a ${percentPrecise(closingChance(business))} chance a round of closing`;
  }
  const idle = business.lines.filter(line => !staffOf(town, line).length);
  if (idle.length === business.lines.length) {
    tone = 'bad';
    text += '. No staff, so it makes nothing';
  }
  return [tone, text + '.'];
}

/**
 * A production line's status sentence: paused, idle, hiring, not exporting, or what its price is doing.
 *
 * @param {ProductionLine} line - the production line
 * @returns {Array<string>} [tone, text]: tone is 'good' or 'bad'
 */
function lineStatus(line) {
  const town = app.town;
  const staffCount = staffOf(town, line).length;
  const roles = plural(roleName(line));
  if (line.paused) {
    return ['bad', `Paused: it let its last ${roleName(line)} go while losing money. It reopens when one would pay for themselves.`];
  }
  if (!staffCount) {
    const most = affordableWage(town, line);
    let affordText = '';
    if (isFinite(most)) {
      affordText = `, and can afford up to ${money(most)}`;
    }
    return ['bad', `Idle: no ${roles}. Offers ${money(line.wage)} a round${affordText}; it keeps the job open.`];
  }
  let tone = 'good';
  if (line.profitEMA < 0) {
    tone = 'bad';
  }
  let profitText = '';
  if (line.business.lines.length > 1) {
    if (line.profitEMA < 0) {
      profitText = `Losing ${money(-line.profitEMA)} a round.`;
    } else {
      profitText = `Making ${money(line.profitEMA)} a round.`;
    }
  }
  let action = '';
  const someoneFree = outOfWorkCount(town) > 0 || freeHomes(town).length;
  const wages = SETTINGS.wages;
  const product = productOf(line);
  if (line.wanted > staffCount) {
    const open = line.wanted - staffCount;
    if (someoneFree) {
      let unfilled = '';
      if (line.vacantRounds >= wages.raiseAfterVacantRounds) {
        unfilled = ` (unfilled ${roundsText(line.vacantRounds)}; the offer rises ${percentPrecise(wages.raiseStep)} every ${roundsText(wages.raiseAfterVacantRounds)} nobody takes it)`;
      }
      action = `Hiring ${open} at ${money(line.wage)} a round${unfilled}.`;
    } else {
      let who = roleName(line);
      if (open > 1) {
        who = roles;
      }
      action = `Wants ${open} more ${who}, but no one is free.`;
    }
  } else if (isExporter(line) && line.exportPays === false) {
    action = `Not exporting: the gateway pays ${priceText(exportPrice(town, product, line.quality))}, less than a unit's inputs (${priceText(line.exportInputs || 0)}), so it makes only what the town buys.`;
  } else if (!isExporter(line)) {
    const rivals = linesMaking(town, product).filter(other => other.business !== line.business && other.quality === line.quality).length;
    if (isSoldOut(line)) {
      action = `Sold out by about ${shortNumber(line.unmetEMA)} a round, so raising its price.`;
    } else if (line.util != null && line.util < SETTINGS.pricing.underUsedBelow && rivals) {
      action = `Only ${percentText(line.util)} busy, so cutting its price.`;
    } else if (line.target && Math.abs(line.price / line.target - 1) > 0.01) {
      action = 'Moving its price towards cost + markup.';
    }
  }
  return [tone, `${profitText} ${action}`.trim()];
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
 * A business's Overview: key numbers, its status, each line's status, and its decisions.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function businessOverview(business) {
  const town = app.town;
  const [tone, text] = businessStatus(business);
  const staff = staffOf(town, business).length;
  let wanted = 0;
  for (const line of business.lines) {
    wanted += line.wanted || 0;
  }
  let cashTone = '';
  if (business.cash < 0) {
    cashTone = 'bad';
  }
  let profitTone = 'good';
  if ((business.profitEMA || 0) < 0) {
    profitTone = 'bad';
  }
  const keyNumbers = tiles([
    [money(business.cash), 'cash', cashTone],
    [signedMoney(business.profitEMA || 0), 'profit a round', profitTone],
    [`${staff}/${Math.max(staff, wanted)}`, 'staff / wanted'],
  ]);
  const statuses = business.lines.map(function (line) {
    const [lineTone, lineText] = lineStatus(line);
    const last = lastRoundOf(line);
    const good = productOf(line);
    const sold = `${unitsOf(last.servedT || 0, good)} sold last round at ${priceText(line.price)}`;
    return `<section class="lineblock">${lineHeading(line)}${facts([sold])}${statusLine(lineTone, lineText)}</section>`;
  }).join('');
  const decisions = decisionList(business, 4) || '<p class="facts">None yet.</p>';
  return keyNumbers + statusLine(tone, text) + statuses + '<h3>Recent decisions</h3>' + decisions + debugButtons(business);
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
 * A line's staff: each worker with their wellbeing (their speed), their commute and how late it makes them, and the
 * jobs it still has open.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineWorkers(line) {
  const town = app.town;
  const staff = staffOf(town, line);
  const rows = staff.map(function (person) {
    const commute = commuteMinutes(town, person);
    let commuteText = 'can’t get there';
    if (Number.isFinite(commute)) {
      commuteText = `${minutesText(commute)} commute`;
    }
    const since = person.jobSince != null ? ` · since round ${person.jobSince}` : '';
    return `<li><span class="face" title="wellbeing ${percentText(person.wb)}">${face(person.wb)}</span><span class="nm">${link(person.household)}</span><span class="muted">${person.name} · speed ${percentText(staffSpeed(person.wb))} · ${commuteText}${since}</span></li>`;
  });
  let open = '';
  if (line.wanted > staff.length) {
    open = facts([`${line.wanted - staff.length} more wanted, offering ${money(line.wage)} a round.`]);
  }
  const cap = facts([`Wage ${money(line.wage)} a round · crew cap ${maxWorkersOf(line)}`]);
  if (!rows.length) {
    return cap + facts(['No staff.']) + open;
  }
  return cap + `<ul class="people">${rows.join('')}</ul>` + open;
}

/**
 * A line's customers: last round's sales and customers turned away, and the households that count it as their usual
 * place.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineVisitors(line) {
  const town = app.town;
  const good = productOf(line);
  const last = lastRoundOf(line);
  const regulars = households(town).filter(household => Object.values(household.usual || {}).includes(line.id));
  const lines = [
    `Last round: ${unitsOf(last.servedT || 0, good)} sold, ${shortNumber(last.unmetT || 0)} turned away`,
  ];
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
 * A line's production: its recipe per unit at its efficiency, its efficiency and why, what it can make this round and
 * what limits it, and what it made, offered and sold in the last round.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineProduction(line) {
  const recipe = recipeOf(line);
  const good = productOf(line);
  const efficiency = line.eff ?? 1;
  const inputs = Object.keys(recipe.inputs).map(function (input) {
    return `${shortNumber(recipe.inputs[input] / Math.max(1e-9, efficiency))} ${goodIcon(input)}`;
  });
  const labour = `${shortNumber(recipe.labour / Math.max(1e-9, efficiency))} worker-rounds`;
  const recipeText = `A unit takes ${[labour, ...inputs].join(' + ')} at ${percentText(efficiency)} efficiency.`;
  const gauge = ringGauge(efficiency, 'efficiency', 'Every input and worker-round a unit takes is divided by this: staff speed × the input quality factor.', shareColor(efficiency, 0.6));
  const why = facts([
    `Efficiency = staff speed ${percentText(line.speed ?? 1)} × input quality ${percentText(line.qualityF ?? 1)}`,
  ]);
  let limit = 'its staff';
  if (line.limitBy === 'outputCap') {
    limit = 'its output cap';
  } else if (line.limitBy && line.limitBy !== 'labour') {
    limit = `its ${line.limitBy}`;
  }
  const last = lastRoundOf(line);
  const now = [
    `This round: can make ${unitsOf(line.capT || 0, good)} (limited by ${limit}; output cap ${shortNumber(line.profile.maxOutput)}), plans ${shortNumber(line.plan || 0)} for expected sales of ${shortNumber(expectedSales(line))}`,
  ];
  if (isStorable(good)) {
    now.push(`Made ${unitsOf(line.made || 0, good)} into stock at its review; ${shortNumber(currentStock(line))} on sale now`);
  } else {
    now.push(`${shortNumber(unitsOnSale(line))} of ${shortNumber(line.offered || 0)} still on sale (made to order; what isn't sold by its next review is lost)`);
  }
  const lastLines = [];
  if (line.lastRound) {
    let made = `made ${shortNumber(last.made || 0)}`;
    if (!isStorable(good)) {
      made = `offered ${shortNumber(last.offered || 0)}, sold ${shortNumber(last.made || 0)}, ${shortNumber(last.unsoldT || 0)} unsold`;
    }
    let exports = '';
    if (last.exportT) {
      exports = `, exported ${shortNumber(last.exportT)}`;
    }
    lastLines.push(`Last round: ${made}, ${shortNumber(last.servedT || 0)} sold in all${exports}, ${shortNumber(last.unmetT || 0)} turned away, ${shortNumber(last.wasteT || 0)} thrown away`);
  }
  const meter = line.business.lastMeter || {};
  const bills = Object.keys(meter).map(utility => `${goodIcon(utility)} ${shortNumber(meter[utility].billed)} for ${money(meter[utility].cost)}`);
  if (bills.length) {
    lastLines.push(`Power and water billed for the building last round: ${bills.join(', ')}`);
  }
  return `<p class="facts">${recipeText}</p><div class="gauges">${gauge}</div>` + why + facts(now) + facts(lastLines);
}

/**
 * A line's money: its price and why, its unit cost part by part, its wage and what it could afford, and its profit.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineFinances(line) {
  const town = app.town;
  const good = productOf(line);
  const unit = GOODS[good].unit;
  const lines = [`Price ${priceText(line.price)} a ${unit}${line.priceWhy ? ': ' + line.priceWhy.toLowerCase() : ''}`];
  if (line.cost) {
    const parts = Object.entries(line.cost.parts).map(([part, value]) => `${part} ${priceText(value)}`);
    lines.push(`Unit cost ${priceText(line.cost.total)} (${parts.join(', ')}) × (1 + markup ${percentPrecise(line.profile.markup)}) = target ${priceText(line.target ?? line.cost.total)}`);
  }
  if (isExporter(line)) {
    lines.push(`The gateway pays ${priceText(exportPrice(town, good, line.quality))} a ${unit} for exports`);
  }
  const most = affordableWage(town, line);
  let affordText = '';
  if (isFinite(most)) {
    affordText = `; it could afford up to ${money(most)}`;
  }
  lines.push(`Wage ${money(line.wage)} a round${affordText}`);
  if (line.business.lines.length > 1) {
    lines.push(`This line's profit: ${signedMoney(line.profitEMA || 0)} a round (recent average)`);
  }
  return facts(lines);
}

/**
 * A business's money: cash, profit and dividends, and the ledger of its last round.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function moneyBlock(business) {
  const keyNumbers = tiles([
    [money(business.cash), 'cash'],
    [signedMoney(business.profitT || 0), 'profit last round'],
    [signedMoney(business.profitEMA || 0), 'recent average'],
  ]);
  const owner = business.owner === 'world' ? 'an outside company' : nameOf(business.owner);
  const note = facts([`Pays ${percentPrecise(SETTINGS.dividends.share)} of its cash above ${money(SETTINGS.dividends.buffer)} to its owner (${owner}) each round. Inputs bought and not used yet count as stock, not cost.`]);
  return keyNumbers + note + '<h4 class="lh">Last round</h4>' + roundLedger(business);
}

/**
 * A line's stores: its output stock and each input it keeps, against its storage caps and its stock target, and what
 * a change of quality threw away.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineStock(line) {
  const recipe = recipeOf(line);
  const good = productOf(line);
  const rows = [];
  if (isStorable(good)) {
    rows.push(`<tr><td>${goodIcon(good)} ${GOODS[good].label} (its output)</td><td>${heldText(line.outputStock, good)}</td><td class="num">cap ${shortNumber(storageCap(line.profile, good))}</td></tr>`);
  } else {
    rows.push(`<tr><td>${goodIcon(good)} ${GOODS[good].label} (its output)</td><td>${shortNumber(unitsOnSale(line))} on sale, made to order</td><td class="num">never kept</td></tr>`);
  }
  for (const input in recipe.inputs) {
    if (isUtilityGood(input) || !isStorable(input)) {
      continue;
    }
    rows.push(`<tr><td>${goodIcon(input)} ${GOODS[input].label}</td><td>${heldText(line.inputStock, input)}</td><td class="num">cap ${shortNumber(storageCap(line.profile, input))}</td></tr>`);
  }
  const notes = [`Keeps ${roundsText(line.profile.stockRounds)} of its inputs on top of each round's use, never past its caps.`];
  const last = lastRoundOf(line);
  const thrown = Object.entries(last.inputWasteT || {}).filter(([, units]) => units > 0.005).map(([input, units]) => `${shortNumber(units)} ${goodIcon(input)}`);
  if (thrown.length) {
    notes.push(`Last round it threw away ${thrown.join(', ')} of inputs over its caps.`);
  }
  if (line.qualityChangeLoss) {
    const loss = line.qualityChangeLoss;
    const parts = loss.parts.map(part => `${shortNumber(part.units)} ${goodName(part.good, part.quality)}`);
    notes.push(`Round ${loss.round}: changed from ${qualityName(loss.from)} to ${qualityName(loss.to)} and threw away ${parts.join(', ') || 'nothing'}.`);
  }
  return `<table class="ledger kept">${rows.join('')}</table>` + facts(notes);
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
    openText = `open ${roundsText(Math.max(0, town.round - openedRound))}`;
  }
  let header = `<h2><span class="em">${business.emoji}</span>${business.name} ${qualityChip(business.quality)}</h2>`;
  header += `<p class="sub">${entry.label} · owned by ${owner} · ${openText} · opened with ${money(business.openingCost)}</p>`;
  if (!business.open) {
    const [tone, text] = businessStatus(business);
    return header + statusLine(tone, text) + '<h3>Log</h3>' + decisionList(business);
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
        return lineSections(business, line => lineWorkers(line) + lineVisitors(line));
      },
    },
    {
      key: 'production',
      label: 'Production',
      render: function () {
        return lineSections(business, lineProduction);
      },
    },
    {
      key: 'finances',
      label: 'Finances',
      render: function () {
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
 * Where a household's money went in its last round: one bar, a segment per kind of spending (and what's left over).
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function moneyBar(household) {
  const payments = lastRoundPayments(household);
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
  let earnsText = `Earned ${money(earn)} last round (income averages ${money(household.incomeEMA || 0)} a round)`;
  if (spent > earn + 0.5) {
    earnsText += ` · spent ${money(spent - earn)} more than it earned`;
  }
  return `<h3>Where the money went <small class="muted">last round</small></h3>
    <div class="mbar">${bar}</div>
    <div class="capkey">${key}</div>
    <p class="facts">${earnsText}</p>`;
}

/**
 * An amount of a want: the whole units wanted this round for a drawn want; otherwise per round or per week.
 *
 * @param {object} want - the want, with per ('round' or 'week') and, if drawn for the round, its rate
 * @param {number} value - the amount
 * @returns {string} the text
 */
function wantAmount(want, value) {
  if (want.rate != null) {
    return `${shortNumber(value)} this round`;
  }
  if (want.per === 'week') {
    return `${shortNumber(value)} a week`;
  }
  return `${shortNumber(value)} a round`;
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
 * @param {object} want - a scored row from the round's shopping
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
    notes.push(`since round ${want.unlocked}`);
  }
  if (need.unlock && want.strength < 0.999) {
    notes.push(`${percentText(want.strength)} strength (grows as they try it)`);
  }
  let markClass = 'muted';
  let mark = '–';
  if (want.amount > 1e-6) {
    [markClass, mark] = wantMark(want);
  } else {
    notes.push('not this round');
  }
  let rate = '';
  if (want.rate != null && Math.abs(want.rate - want.amount) > 1e-6) {
    rate = ` <small class="muted" title="Wanted on average; each round's amount is drawn from it in whole units">(${shortNumber(want.rate)} a round on average)</small>`;
  }
  return `<tr><td title="${countsInWords(need)} · ${amountInWords(need)}">${need.icon || ''} ${want.label}</td><td>${wantAmount(want, want.amount)}${rate}</td><td class="${markClass}">${mark}</td><td class="muted">${notes.join(' · ')}</td></tr>`;
}

/**
 * The table rows for the home's needs (shelter, power, water: one amount for everyone living there).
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
      note = 'couldn’t afford it all';
    } else {
      note = `${priceText(town.svcPrice[need.goods[0]] || 0)} each`;
    }
    const [markClass, mark] = wantMark(entry);
    return `<tr><td title="${amountInWords(need)}">${need.icon || ''} ${entry.label}</td><td>${shortNumber(entry.amount)} a round</td><td class="${markClass}">${mark}</td><td class="muted">${note}</td></tr>`;
  }).join('');
}

/**
 * What the household's people wanted in its last round, person by person, then the home's needs, then the wants not
 * yet possible and what they wait for.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML, or '' before its first review
 */
function wantsBlock(household) {
  const town = app.town;
  const shopping = household.shopping;
  if (!shopping || !shopping.wants) {
    return '';
  }
  let rows = '';
  for (const person of membersOf(town, household)) {
    const own = shopping.wants.filter(want => want.person === person.id && want.on && (want.amount > 1e-6 || want.rate > 1e-6));
    rows += `<tr><td colspan="4"><b>${person.name}</b> <small class="muted">contentment ${percentText(person.contentmentToday ?? 1)}</small></td></tr>`;
    rows += own.map(wantRow).join('');
  }
  rows += '<tr><td colspan="4"><b>Home</b> <small class="muted">shared by everyone living there</small></td></tr>';
  rows += homeNeedRows(household);

  const laterKeys = [];
  for (const want of shopping.wants) {
    if (!want.on && NEED_BY_KEY[want.key].unlock && !laterKeys.includes(want.key)) {
      laterKeys.push(want.key);
    }
  }
  const later = laterKeys.map(function (key) {
    const need = NEED_BY_KEY[key];
    const unlock = need.unlock;
    const rounds = unlock.afterRounds - (town.round - household.since);
    const waits = [];
    if (rounds > 0) {
      waits.push(`after ${roundsText(rounds)} more here`);
    }
    if ((household.incomeEMA || 0) < unlock.minIncome) {
      waits.push(`once earning ${money(unlock.minIncome)} a round`);
    }
    return `${need.label} (${waits.join(', ') || 'once the needs below are reliably met'})`;
  });
  let laterText = '';
  if (later.length) {
    laterText = `<p class="facts">Not yet: ${later.join(' · ')}</p>`;
  }
  return `<h3>Wants <small class="muted">last round · contentment ${percentText(household.contentmentToday ?? 1)}</small></h3><table class="ledger wants">${rows}</table>${laterText}`;
}

/**
 * Who went without what in the last round, and why, in one sentence.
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
    return `${person ? person.name : 'someone'} had ${shortNumber(entry.got)} of ${shortNumber(entry.amount)} ${need.unit ? plural(need.unit) : need.label.toLowerCase()} (${entry.why})`;
  });
  return `Went without last round: ${parts.join('; ')}.`;
}

/**
 * The household's status sentence: an owner, looking for work (and the chance of leaving), doing well, or short of
 * something basic.
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores from its last round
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
    const grace = SETTINGS.migration.leaving.graceRounds - (household.unempRounds || 0);
    const rounds = Math.round(wealth(household) / livingCost(household));
    let leaving = `A ${percentPrecise(leaveChance(household))} chance a round of leaving town`;
    if (grace > 0) {
      leaving = `Starts thinking of leaving town in ${roundsText(grace)}`;
    }
    return ['bad', `${look} ${leaving} (savings cover ${roundsText(rounds)}).`];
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
    return [tone, `Short on ${NEED_BY_KEY[lowest.key].label.toLowerCase()} (${percentText(basicLevel(lowest))} met last round).`];
  }
  return ['good', ''];
}

/**
 * The bars for a household's basic needs: its home, what it eats (and where it bought it), and its bills.
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores from its last round
 * @returns {string} the HTML
 */
function basicNeedBars(household, basics) {
  const town = app.town;
  const home = town.byId[household.home];
  const needs = household.needs || {};
  const shopping = household.shopping || {};
  let html = '';
  for (const entry of basics) {
    const need = NEED_BY_KEY[entry.key];
    if (need.buying === 'home') {
      const unit = unitOf(town, household);
      let where = link(home.id);
      if (home.units.length > 1) {
        where = `${link(home.id)} ${unitName(home, unit).toLowerCase()}`;
      }
      let note = `${where}, ${qualityName(home.quality)}, ${priceText(unitRent(home, unit))} a round`;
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
      const budget = (shopping.budget || {}).total || 0;
      html += needBar(need.icon || '', need.label, basicLevel(entry), `${parts.join(' + ') || 'nothing'} · ${priceText(budget)} budget · ${shortNumber(entry.amount)} a round`);
    } else if (need.buying === 'utility') {
      const met = needs[entry.key] || { units: 0 };
      let note = `${shortNumber(met.units)} of ${shortNumber(entry.amount)} units`;
      if (met.units < entry.amount - 1e-6) {
        note += ': couldn’t afford it all';
      }
      html += needBar(need.icon || goodIcon(need.goods[0]), need.label, basicLevel(entry), note);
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
    let work = `looking for work (${roundsText(person.roundsLooking || 0)})`;
    if (person.job) {
      const line = town.byId[person.job];
      const commute = commuteMinutes(town, person);
      let commuteText = 'can’t get there';
      if (Number.isFinite(commute)) {
        commuteText = `${minutesText(commute)} commute`;
      }
      work = `${roleName(line)} at ${link(line.business.id)} · ${money(line.wage)} a round · ${commuteText}`;
    }
    return `<li><span class="face" title="wellbeing ${percentText(person.wb)}">${face(person.wb)}</span><span class="nm">${person.name}</span><span class="muted">${work} · wellbeing ${percentText(person.wb)}</span></li>`;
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
    lines.push(`Walks to: ${trips.join(' · ')}`);
  }
  if (household.travelFeel != null) {
    lines.push(`How trips feel: ${percentText(household.travelFeel)} (${percentPrecise(SETTINGS.travel.contentmentShare)} of contentment)`);
  }
  return `<ul class="people">${rows}</ul>` + facts(lines);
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
  let work = `nobody working for ${roundsText(household.unempRounds || 0)}`;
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
    wageTile = [money(householdWages(town, household)), 'wages a round'];
  }
  let savingsLabel = 'cash and savings';
  if (household.bank > 1) {
    savingsLabel = `incl. ${money(household.bank)} in bank`;
  }
  const keyNumbers = tiles([
    [percentText(household.wb), 'wellbeing', wellbeingTone],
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
        return keyNumbers + statusLine(tone, text) + facts([wentWithoutText(household)]) + basicNeedBars(household, basics) + '<h3>Recent decisions</h3>' + decisions;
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
      key: 'wants',
      label: 'Needs & wants',
      render: function () {
        return wantsBlock(household) || '<p class="facts">Nothing yet: it hasn’t been reviewed.</p>';
      },
    },
    {
      key: 'money',
      label: 'Money',
      render: function () {
        return moneyBar(household) + '<h4 class="lh">Last round</h4>' + roundLedger(household);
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
    parts.push('Its upkeep wasn’t paid last round, so it is wearing down');
    const next = HOMES.qualityDrops.filter(threshold => home.condition >= threshold - 1e-12).sort((a, b) => b - a)[0];
    if (next != null && qualityIndex(home.quality) > 0) {
      const rounds = Math.ceil((home.condition - next) / SETTINGS.homes.decayPerRound);
      parts.push(`it drops a quality in about ${roundsText(Math.max(1, rounds))} at this rate`);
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
      rent = ` · ${priceText(unitRent(home, unit))} a round`;
    }
    return `<tr><td>${unitName(home, unit)}</td><td>${unit.bedrooms} bedroom${unit.bedrooms === 1 ? '' : 's'}${rent}</td><td>${who}</td></tr>`;
  });
  return `<table class="ledger">${rows.join('')}</table>`;
}

/**
 * What a home costs to keep and to live in: its upkeep and repair, and each kind of unit's rent, power and water and
 * cost a round with bills.
 *
 * @param {Home} home - the home building
 * @returns {string} the HTML
 */
function homeCostBlock(home) {
  const town = app.town;
  const lines = [
    `Upkeep ${priceText(buildingUpkeep(home))} a round for the building (by the quality it was built to, ${qualityName(home.built)})`,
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
    lines.push(`${who}: ${rent}uses ${useText} a round; ${priceText(homeCostARound(town, home, unit))} a round with bills`);
  }
  if (home.tenure === 'rent') {
    lines.push(`Rent collected ${money(home.revEMA || 0)} a round − upkeep ${money(home.upkeepT || 0)} = ${signedMoney(home.profitEMA || 0)} (recent average)`);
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
  const kinds = HOME_TYPES[home.homeType].units.map(unitKind => `${unitKind.count} of ${unitKind.bedrooms} bedroom${unitKind.bedrooms === 1 ? '' : 's'}`);
  if (home.tenure === 'own') {
    header += `<p class="sub">${HOME_TYPES[home.homeType].label}: ${kinds.join(' and ')} · lived in by its owner</p>`;
  } else {
    header += `<p class="sub">${flatsText(home.cap)}: ${kinds.join(' and ')} · owned by ${landlord}</p>`;
  }
  let conditionTone = '';
  if (qualityIndex(home.quality) < qualityIndex(home.built)) {
    conditionTone = 'bad';
  }
  const conditionTile = [percentText(home.condition), `condition · built ${qualityName(home.built)}`, conditionTone];
  let keyNumbers;
  if (home.tenure === 'own') {
    keyNumbers = tiles([
      conditionTile,
      [priceText(buildingUpkeep(home)), 'upkeep a round'],
    ]);
  } else {
    keyNumbers = tiles([
      [priceText(home.price || 0), 'rent a round'],
      [`${occupants.length}/${home.cap}`, 'occupied'],
      conditionTile,
      [signedMoney(home.profitEMA || 0), 'a round to its owner'],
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
        return keyNumbers + statusLine(tone, `${occupancyText} ${text}`.trim()) + (decisionList(home) || '<p class="facts">No decisions yet.</p>');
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

// ----- The outside world -----------------------------------------------------------------------------------------------

/**
 * The view of the outside world: what the town traded with it in the last round, through its gateways.
 *
 * @param {Outside} world - the outside world
 * @returns {string} the HTML
 */
function renderWorldNode(world) {
  const town = app.town;
  const payments = lastRoundPayments(world);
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
  const exports = total(payments.moneyOut, category => Boolean(GOODS[category]) && !isUtilityGood(category));
  const imports = total(payments.moneyIn, category => Boolean(GOODS[category]) && !isUtilityGood(category));
  const network = total(payments.moneyIn, category => isUtilityGood(category));
  const haulage = total(payments.moneyIn, category => category === 'haulage');
  const leaks = total(payments.moneyIn, category => ['dividends', 'shelter', 'savings', 'upkeep', 'repairs'].includes(category));
  let html = '<h2><span class="em">🌍</span>Outside world</h2><p class="sub">Trades with the town’s businesses through its gateways; households buy only in town</p>';
  html += tiles([
    [money(exports), 'town exported last round'],
    [money(imports), 'town imported'],
    [money(network), 'power and water from the network'],
    [money(haulage), 'local haulage'],
  ]);
  const gateways = town.gateways.map(gateway => `${gateway.name}: ${shortNumber(gateway.spacesUsed / WORLD.truckSpaces)} of ${gateway.trucksPerRound} truckloads used this round`);
  html += facts([
    ...gateways,
    `Out of town last round: profits, rent, upkeep and savings ${money(leaks)}.`,
    'Prices and net trade for every good are on the Prices tab.',
  ]);
  return html;
}

/**
 * The view for any node.
 *
 * @param {object} node - a business, household, home or the outside world
 * @returns {string} the HTML
 */
export function inspectorHtml(node) {
  if (node.kind === 'household') {
    return renderHousehold(node);
  }
  if (node.kind === 'firm') {
    return renderBusiness(node);
  }
  if (node.kind === 'residence') {
    return renderHome(node);
  }
  return renderWorldNode(node);
}

/**
 * Wires up a freshly drawn view: the tabs choose a section, links select their node, "Earlier" remembers whether it's
 * open, and the debug buttons run their action.
 *
 * @param {HTMLElement} container - the element holding the view
 * @param {function(): void} redraw - draws the view again (after a debug action)
 * @param {function(): void} afterAction - called after a debug action (to refresh the log and controls)
 * @returns {void}
 */
export function bindInspector(container, redraw, afterAction) {
  bindTabs(container, redraw);
  for (const button of container.querySelectorAll('.lnk')) {
    button.addEventListener('click', function () {
      selectById(button.dataset.id);
    });
  }
  const earlier = container.querySelector('details.earlier');
  if (earlier) {
    earlier.addEventListener('toggle', function () {
      earlierOpen = earlier.open;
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
