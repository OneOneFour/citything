// inspector.js: The inspector's views, as HTML: a business (its money, then one block per production line), a
// household (and its people), a home and the outside world. Every view has the same shape: name → one subtitle line →
// tabs (tabs.js), the first an Overview of key numbers → one status sentence → recent decisions, the others the
// details. A view with only one natural section (a closed business, an owner's house, the outside world) has no tabs.
// The floating card (card.js) shows them.

import {
  BEHAVIOUR, BUSINESS_TYPES, GOODS, HOMES, LOCAL_MATERIALS, NEED_BY_KEY, QUALITY_KEYS, ROLES, SETTINGS, SHOP_GOODS, UTILITIES,
  WORLD, actions, affordableWage, amountInWords, basicLevel, buildingUpkeep, closingChance, countsInWords, educationLabel,
  exportPrice, freeHomes, hasWork, homeAmounts, householdWages, households, isExporter, isLocalOnly,
  isUtility, isUtilityGood, leaveChance, linesMaking, livingCost, materialOf, maxWorkersOf, membersOf, needUnit,
  openingHours, people, peopleOutOfWork, personPosition, productOf, propertiesLabel, qualityIndex, recipeOf, staffInNow,
  staffOf, staffSpeed, storageCap, sum, timeOfDayText, vacancies, wealth, isStorable, madeSoFarAt, stockAt,
  HOME_TYPES, residentOf, unitName, unitOf, unitRent,
  sellsFromStock, cooksToOrder, serviceCapacity, lineVisitors, tripOf, plansOf, pantryCap,
  stockByQualityAt, listByQuality, goodsHeld, goodTotal, inventoryTotal, deliveriesFor, coverDaysOf,
  stalledMinutes, deliveriesOf, daysText, STOCKPILED_GOODS, stockpileRuleOf, outsideMarketIndex, outsideNeglectChance,
} from '../engine/index.js';
import { app } from './state.js';
import {
  activityText, face, facts, flowSum, goodBadge, goodIcon, goodIconWithMark, goodName, link, money, nameOf, needBar,
  oneUnit, percentPrecise, percentText, plural, priceText, qualityChip, qualityName, shareColor, shortNumber,
  signedMoney, statusLine, tiles, unitsOf, minutesText, vanPlaceName,
} from './format.js';
import { isVisible } from './relations.js';
import { selectById } from './selection.js';
import { bindTabs, tabbedCard } from './tabs.js';

// whether the "Earlier" decisions are open, kept across redraws
let earlierOpen = false;
// whether the ledgers split each row into in-town and outside trade
let splitLedger = false;
// a worker is "new" for this many days
const NEW_DAYS = 30;

/**
 * A line as it was over its last full day: its figures for that day (kept at the rollover as line.lastDay: made,
 * served, turned away, wasted, its inputs, its plan...) over the line itself, so a view of "the day" reads the whole
 * day that has just closed rather than the few hours of today so far. A line with no full day yet is itself.
 *
 * @param {ProductionLine} line - the production line
 * @returns {ProductionLine} a read-only view of it as of its last full day
 */
function lastDayOf(line) {
  if (!line.lastDay) {
    return line;
  }
  return Object.assign(Object.create(line), line.lastDay);
}

/**
 * A node's recent decisions as a list. A run of price changes for the same unit (a business with several lines logs
 * each line's prices) folds into one line; older decisions sit behind "Earlier" (kept open across redraws).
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
      previous.first = decision.day;
      previous.count++;
      continue;
    }
    if (priceChange) {
      rows.push({ day: decision.day, first: decision.day, price: priceChange[1], unit: priceChange[2], from: null, count: 1, text: decision.text });
    } else {
      rows.push({ day: decision.day, first: decision.day, text: decision.text });
    }
  }
  /**
   * One row of the list.
   *
   * @param {object} row - a decision, or a folded run of price changes
   * @returns {string} the HTML
   */
  function item(row) {
    let days = `${row.first}–${row.day}`;
    if (row.first === row.day) {
      days = String(row.day);
    }
    let text = row.text.replace(/: (charging|raising|lowering)[^:]*cost plus (its )?markup$/i, '');
    if (row.price && row.count > 1) {
      text = `Price $${row.from} → $${row.price} a ${row.unit} (${row.count} changes)`;
    }
    return `<li><span class="d">Day ${days}</span> ${text}</li>`;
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

// ----- Businesses ------------------------------------------------------------------------------------------------------
// A business view: a header (name, kind, quality, owner, age), then five tabs. Overview: its status, a row per
// production line and each line's status, and the decision log. Workers + Visitors: who is in now, and each line's
// staff and customers. Production: each line's recipe drawn (efficiency, capacity) and its supply and demand. Finances:
// its money (cash, yesterday by line, dividends), and each line's price and ledger. Store / Stockpile: what each line
// took in and made today (nothing is kept overnight yet).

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
 * The role a production line hires, as a heading: plural, with its field of work and the education it needs, e.g.
 * 'Chefs · culinary · no qualifications'.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the heading, as HTML
 */
function roleTitle(line) {
  const role = ROLES[line.profile.role];
  return `${plural(role.label)} <small class="muted">· ${role.type} · ${educationLabel(role.education)}</small>`;
}

/**
 * The business's status sentence: closed and why, or what it makes or loses a day, and, in debt, its chance of closing.
 *
 * @param {Business} business - the business
 * @returns {Array<string>} [tone, text]: tone is 'good' or 'bad'
 */
function businessStatus(business) {
  const town = app.town;
  if (!business.open) {
    const closed = business.decisions.find(decision => /^Closed/.test(decision.text)) || {};
    let when = '';
    if (closed.day) {
      when = `Day ${closed.day}: `;
    }
    return ['bad', `${when}${closed.text || 'Closed'}.`];
  }
  let tone = 'good';
  let text = `Making ${money(business.profitEMA)} a day`;
  if (business.profitEMA < 0) {
    tone = 'bad';
    text = `Losing ${money(-business.profitEMA)} a day`;
  }
  if (business.cash < 0) {
    tone = 'bad';
    text += `; ${money(-business.cash)} in debt, so a ${percentPrecise(closingChance(business))} chance a day of closing`;
  }
  const idle = business.lines.filter(line => !staffOf(town, line).length);
  if (idle.length === business.lines.length) {
    tone = 'bad';
    text += '. No staff, so it makes nothing';
  }
  return [tone, text + '.'];
}

/**
 * A production line's status sentence: idle, hiring, not exporting, not hiring and why, or what its price is doing. For a
 * business with several lines it starts with what the line makes or loses a day.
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
    return ['bad', `Idle: no ${roles}. Offers ${money(line.wage)} a day${affordText}; it keeps the job open.`];
  }
  let tone = 'good';
  if (line.profitEMA < 0) {
    tone = 'bad';
  }
  let profitText = '';
  if (line.business.lines.length > 1) {
    if (line.profitEMA < 0) {
      profitText = `Losing ${money(-line.profitEMA)} a day.`;
    } else {
      profitText = `Making ${money(line.profitEMA)} a day.`;
    }
  }
  let action = '';
  const someoneFree = peopleOutOfWork(town).length > 0 || freeHomes(town).length;
  const wages = SETTINGS.wages;
  const product = productOf(line);
  const madeLess = isFinite(line.capT) && (line.made || 0) < 0.97 * line.capT;
  if (line.wanted > staffCount) {
    const open = line.wanted - staffCount;
    if (someoneFree) {
      let unfilled = '';
      if (line.vacantDays >= wages.raiseAfterVacantDays) {
        unfilled = ` (unfilled ${line.vacantDays} days; the offer rises ${percentPrecise(wages.raiseStep)} every ${wages.raiseAfterVacantDays} days nobody takes it)`;
      }
      action = `Hiring ${open} at ${money(line.wage)} a day${unfilled}.`;
    } else {
      let who = roleName(line);
      if (open > 1) {
        who = roles;
      }
      action = `Wants ${open} more ${who}, but no one is free.`;
    }
  } else if (isExporter(line) && line.exportPays === false) {
    action = `Not exporting: the outside pays ${priceText(exportPrice(town, product, line.quality))}, less than a unit's inputs (${priceText(line.exportInputs || 0)}), so it makes only what the town buys.`;
  } else if (staffCount < maxWorkersOf(line) && madeLess && !isExporter(line)) {
    action = `Not hiring: customers buy ${shortNumber(line.made || 0)} of the ${shortNumber(line.capT)} it can make.`;
  } else if (staffCount < maxWorkersOf(line) && line.limitBy === 'labour' && !isSoldOut(line) && line.profitEMA < SETTINGS.hiring.profitShareOfWage * line.wage) {
    action = 'Not hiring yet: it would need to sell out or earn more.';
  } else if (!isExporter(line)) {
    const rivals = linesMaking(town, product).filter(other => other.business !== line.business && other.quality === line.quality).length;
    if (isSoldOut(line)) {
      action = `Sold out by about ${shortNumber(line.unmetEMA)} a day, so raising its price.`;
    } else if (line.util != null && line.util < SETTINGS.pricing.underUsedBelow && rivals) {
      action = `Only ${percentText(line.util)} busy, so cutting its price.`;
    } else if (line.target && Math.abs(line.price / line.target - 1) > 0.01) {
      action = 'Moving its price towards cost + markup.';
    }
  }
  return [tone, `${profitText} ${action}`.trim()];
}

/**
 * Arrows from each input box to the efficiency gauge, as an SVG.
 *
 * @param {number} inputCount - how many input boxes there are
 * @returns {string} the SVG
 */
function flowArrows(inputCount) {
  const height = inputCount * 34;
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
 * The efficiency gauge: green from 80%, amber from 60%, red below.
 *
 * @param {number} efficiency - staff wellbeing × input quality factor
 * @returns {string} the HTML
 */
function efficiencyGauge(efficiency) {
  const title = 'Efficiency: every input and worker-day a unit takes is divided by this. It is staff wellbeing × the input quality factor.';
  return ringGauge(efficiency, 'efficiency', title, shareColor(efficiency, 0.6));
}

/**
 * What makes up a line's efficiency, drawn: its staff's wellbeing (their faces) × the quality of the material it uses
 * against the quality its recipe expects (the worst ingredient counts).
 *
 * @param {ProductionLine} line - the production line
 * @param {object} recipe - its per-unit recipe
 * @returns {string} the HTML
 */
function efficiencyBreakdown(line, recipe) {
  const staff = staffOf(app.town, line);
  const speed = line.speed ?? 1;
  const material = materialOf(recipe);
  const parts = [];
  let faces = '👷';
  if (staff.length) {
    faces = staff.map(worker => face(worker.wb)).join('');
  }
  parts.push(`<span class="ef" title="Staff wellbeing: each worker gets that share of a worker-day done">${faces} <b>${percentText(speed)}</b></span>`);
  if (material) {
    // each ingredient: the quality it mostly got → the quality it expects, and its factor; with several, the worst counts
    const factors = line.ingredientFactors || [];
    const items = [];
    for (const ingredient of recipe.ingredients) {
      if (ingredient.good !== material) {
        continue;
      }
      const reservations = (line.from || []).filter(reservation => reservation.ingredient === ingredient.quality);
      reservations.sort((a, b) => b.amount - a.amount);
      const mostlyFrom = reservations[0];
      const factorEntry = factors.find(entry => entry.quality === ingredient.quality) || {};
      if (mostlyFrom && mostlyFrom.quality) {
        items.push({ ingredient, got: mostlyFrom.quality, factor: factorEntry.y });
      }
    }
    let worst = null;
    if (items.length > 1) {
      worst = items[0];
      for (const item of items) {
        if (item.factor < worst.factor) {
          worst = item;
        }
      }
    }
    const materialName = GOODS[material].label.toLowerCase();
    /**
     * One ingredient's chip: what it got → what it expects, and its factor.
     *
     * @param {object} item - the ingredient, the quality it got and its factor
     * @returns {string} the HTML
     */
    function chip(item) {
      const expected = item.ingredient.quality;
      const differs = item.got !== expected;
      let title = `${qualityName(expected)} ${materialName}: uses ${qualityName(item.got)}`;
      if (differs) {
        title += `, the recipe expects ${qualityName(expected)}`;
      }
      if (worst === item) {
        title += ' · the worst ingredient, so it sets the factor';
      }
      let worstClass = '';
      if (worst === item) {
        worstClass = ' worst';
      }
      let expectedChip = '';
      if (differs) {
        expectedChip = `<span class="muted">→</span>${qualityChip(expected)}`;
      }
      return `<span class="ef${worstClass}" title="${title}">${goodIcon(material)} ${qualityChip(item.got)}${expectedChip} <b>${percentText(item.factor)}</b></span>`;
    }
    if (items.length === 1) {
      parts.push(chip(items[0]));
    } else if (items.length > 1) {
      parts.push(`<span class="efl">worst of ${items.map(chip).join(' ')}</span>`);
    }
  }
  return `<div class="effk">${parts.join('<span class="x">×</span>')}<span class="x">=</span><b class="eftot">${percentText(line.eff ?? speed)}</b></div>${roundingLoss(line, recipe)}`;
}

/**
 * A meter reading in units: to one decimal place under 100 (so 17.6 used of 18 billed doesn't read "18 of 18").
 *
 * @param {number} units - the units
 * @returns {string} the text
 */
function meterNumber(units) {
  if (units >= 100) {
    return Math.round(units).toString();
  }
  return (Math.round(units * 10) / 10).toString();
}

/**
 * What whole units cost a line today, as a row under its efficiency: for each of its power and water, the share of
 * the bill it used (the building's meter rounds up to whole units once a day), and for a service its part-made unit
 * lost at closing. Nothing when nothing was lost.
 *
 * @param {ProductionLine} line - the production line
 * @param {object} recipe - its per-unit recipe
 * @returns {string} the HTML, or ''
 */
function roundingLoss(line, recipe) {
  const chips = [];
  for (const good of Object.keys(recipe.inputs)) {
    const meter = (line.meterT || {})[good];
    if (!isUtilityGood(good) || !meter || meter.billed <= 1e-9 || meter.used / meter.billed > 0.995) {
      continue;
    }
    const usedShare = meter.used / meter.billed;
    const title = `${GOODS[good].label}: ${meterNumber(meter.used)} used of ${meterNumber(meter.billed)} billed. The meter rounds up to whole units once a day for the whole building; the rest is paid for and not used.`;
    chips.push(`<span class="ef" title="${title}">${goodIcon(good)} ${meterNumber(meter.used)}<span class="muted">/</span>${meterNumber(meter.billed)} <b>${percentText(usedShare)}</b></span>`);
  }
  const product = productOf(line);
  if ((line.partLostT || 0) > 0.005) {
    const title = `A ${GOODS[product].unit} it had started but couldn't finish by closing: a service can't be kept, so it's lost.`;
    chips.push(`<span class="ef" title="${title}">${goodIcon(product)} <b>${shortNumber(line.partLostT)}</b> part-made, lost</span>`);
  }
  if (!chips.length) {
    return '';
  }
  return `<div class="effk"><span class="muted" title="Goods are bought and made in whole units only">Rounding loss</span>${chips.join(' ')}</div>`;
}

/**
 * How much of an input's demand is met today (for a material, one ingredient of it), and why not.
 *
 * @param {ProductionLine} line - the production line
 * @param {object} recipe - its per-unit recipe
 * @param {string} good - the input
 * @param {object|null} [ingredient] - for a material, the ingredient (its quality and amount)
 * @returns {{share: number, why: string}} the share that arrived (1 = all), and why it fell short
 */
function inputSupply(line, recipe, good, ingredient) {
  const town = app.town;
  if (LOCAL_MATERIALS[good]) {
    const record = (line.inputs || {})[good];
    let ingredientRecord = null;
    if (record && record.ingredients && ingredient) {
      ingredientRecord = record.ingredients.find(entry => entry.quality === ingredient.quality);
    }
    let wanted = (line.capPlan || 0) * recipe.inputs[good] / (line.eff || 1);
    let got = 0;
    if (ingredientRecord) {
      wanted = ingredientRecord.wanted;
      got = ingredientRecord.got;
    } else if (record) {
      got = record.got;
    }
    let share = 1;
    if (wanted > 1e-9 && record) {
      share = Math.min(1, got / wanted);
    }
    let why = 'No one in town makes it.';
    if (linesMaking(town, good).length) {
      why = 'Its local suppliers are sold out.';
    }
    return { share, why };
  }
  if (isUtilityGood(good)) {
    let share = town.avail[good];
    if (isUtility(line)) {
      share = town.availU[good] ?? 1;
    }
    const suppliers = linesMaking(town, good);
    let canMake = 0;
    for (const supplier of suppliers) {
      if (isFinite(supplier.capT)) {
        canMake += supplier.capT;
      }
    }
    const limit = suppliers.map(supplier => supplier.limitBy).filter(Boolean)[0];
    let limitText = '';
    if (limit) {
      let limitName = limit;
      if (limit === 'labour') {
        limitName = 'staff';
      } else if (limit === 'outputCap') {
        limitName = 'output cap';
      } else if (GOODS[limit]) {
        limitName = GOODS[limit].label.toLowerCase();
      }
      limitText = ` (limit: ${limitName})`;
    }
    const goodLabel = GOODS[good].label.toLowerCase();
    let why;
    if (!suppliers.length) {
      let cannotImport = '';
      if (isLocalOnly(good)) {
        cannotImport = ', and it can’t be imported';
      }
      why = `No one in town supplies ${goodLabel}${cannotImport}.`;
    } else {
      let importsText = ', and imports fill the rest';
      if (isLocalOnly(good)) {
        importsText = '';
      }
      const names = suppliers.map(supplier => link(supplier.id)).join(' and ');
      why = `The town wants ${shortNumber(town.svcDemand[good] || 0)} a day; ${names} can make ${shortNumber(canMake)}${limitText}${importsText}.`;
    }
    return { share, why };
  }
  return { share: 1, why: '' };
}

/**
 * A line's recipe, drawn: a box for each input (the total used today, filled to the share of what it needed that
 * arrived; a material gets one box per ingredient) → the efficiency gauge → the output box (made today); then what makes
 * up efficiency, any shortage, and the capacity bar.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function recipeFlow(line) {
  const recipe = recipeOf(line);
  const product = productOf(line);
  const made = line.made || 0;
  const shortages = [];
  const inputs = [];
  for (const good of Object.keys(recipe.inputs)) {
    if (LOCAL_MATERIALS[good]) {
      for (const ingredient of recipe.ingredients) {
        if (ingredient.good === good) {
          inputs.push({ good, ingredient });
        }
      }
    } else {
      inputs.push({ good, ingredient: null });
    }
  }
  const boxes = inputs.map(function ({ good, ingredient }) {
    let perUnitAmount = recipe.inputs[good];
    let quality = null;
    let label = GOODS[good].label.toLowerCase();
    if (ingredient) {
      perUnitAmount = ingredient.amount;
      quality = ingredient.quality;
      label = `${qualityName(quality)} ${GOODS[good].label.toLowerCase()}`;
    }
    perUnitAmount = perUnitAmount * (line.inputScale ?? 1);
    const share = inputSupply(line, recipe, good, ingredient).share;
    const short = share < 0.995;
    if (short) {
      shortages.push(`${goodIconWithMark(good, quality)} ${percentText(share)}`);
    }
    let unitWord = plural(GOODS[good].unit);
    if (GOODS[good].unit === 'unit') {
      unitWord = '';
    }
    let shortClass = '';
    if (short) {
      shortClass = ' short';
    }
    const used = perUnitAmount * made;
    let title = `${unitsOf(perUnitAmount, good)} of ${label} per ${GOODS[product].unit} × ${shortNumber(made)} made · ${percentText(share)} of what it needs arrives`;
    // power and water: the bar shows the share of the bill used (the building's meter rounds up to whole units)
    const meter = (line.meterT || {})[good];
    let fill = share;
    if (isUtilityGood(good) && meter && meter.billed > 1e-9) {
      fill = Math.min(1, meter.used / meter.billed);
      unitWord = `billed ${meterNumber(meter.billed)}`;
      title = `${meterNumber(meter.used)} of ${label} used, ${meterNumber(meter.billed)} billed: the building's meter rounds up to whole units once a day, and this line pays its share by use · ${percentText(fill)} of what it pays for is used`;
      if (short) {
        title += ` · only ${percentText(share)} of what it needs arrives`;
      }
    }
    let usedText = shortNumber(used);
    if (isUtilityGood(good)) {
      usedText = meterNumber(used);
    }
    return `<div class="ib${shortClass}" title="${title}"><span class="ibf" style="width:${fill * 100}%"></span>${goodBadge(good, quality)}<b>${usedText}</b><small>${unitWord}</small></div>`;
  }).join('');
  let qualityChipHtml = '';
  if (line.quality) {
    qualityChipHtml = `<span class="otc">${qualityChip(line.quality)}</span>`;
  }
  let shortText = '';
  if (shortages.length) {
    shortText = `<p class="shortwhy">⚠️ Not enough supply: ${shortages.join(' · ')} of what it needs arrived</p>`;
  }
  return `<div class="flow"><div class="ins">${boxes}</div>${flowArrows(inputs.length)}${efficiencyGauge(line.eff ?? 1)}<span class="fa1">→</span>
    <div class="ob" title="Made today"><span class="ot">×${shortNumber(made)} ${goodBadge(product, null)}</span>${qualityChipHtml}<small>made today</small></div></div>
    ${efficiencyBreakdown(line, recipe)}
    ${shortText}
    ${capacityBar(line)}`;
}

/**
 * The capacity bar: what the line made today, what it could make today (its staff × efficiency, as far as its inputs
 * arrived, up to its output cap) and its output cap. Underneath, the chain from staff to what it made.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function capacityBar(line) {
  const recipe = recipeOf(line);
  const staffCount = staffOf(app.town, line).length;
  const outputCap = line.profile.maxOutput;
  const made = line.made || 0;
  let canMakeToday = made;
  if (isFinite(line.capT)) {
    canMakeToday = line.capT || 0;
  }
  canMakeToday = Math.min(outputCap, canMakeToday);
  let atFullEfficiency = outputCap;
  if (recipe.labour > 0) {
    atFullEfficiency = Math.min(outputCap, staffCount / recipe.labour);
  }
  /**
   * A width on the bar for some units, as a percentage of the output cap.
   *
   * @param {number} units - the units
   * @returns {number} the width, 0–100
   */
  function widthOf(units) {
    return Math.max(0, Math.min(100, units / outputCap * 100));
  }
  // the chain from capacity to what it made: staff at 100% × efficiency × supply (the scarcest input) → could make;
  // customers may take less
  const efficiency = line.eff ?? 1;
  const supplies = Object.keys(recipe.inputs).map(good => ({ good, share: inputSupply(line, recipe, good).share }));
  supplies.sort((a, b) => a.share - b.share);
  const scarcest = supplies[0];
  let supplyShare = 1;
  if (scarcest) {
    supplyShare = Math.min(1, scarcest.share);
  }
  const couldMake = Math.min(outputCap, atFullEfficiency * efficiency * supplyShare);
  const chips = [`<span class="ef" title="Its staff at 100% efficiency">👷 <b>${shortNumber(atFullEfficiency)}</b></span>`];
  if (Math.round(efficiency * 100) !== 100) {
    chips.push(`<span class="ef" title="Efficiency: each unit takes 1/${percentText(efficiency)} of its inputs and staff time">⚙️ <b>${percentText(efficiency)}</b></span>`);
  }
  if (supplyShare < 0.995) {
    chips.push(`<span class="ef short" title="Only ${percentText(supplyShare)} of the ${GOODS[scarcest.good].label.toLowerCase()} it needs arrives">${goodIcon(scarcest.good)} <b>${percentText(supplyShare)}</b></span>`);
  }
  let result = `<b class="eftot">${shortNumber(made)}</b>`;
  if (made < couldMake - 0.05) {
    result = `<span class="ef" title="What it could make today">${shortNumber(couldMake)}</span><span class="x">→</span><span class="ef" title="Customers took only this much">🧍 <b>${shortNumber(made)}</b></span>`;
  }
  let chain = '';
  if (staffCount) {
    chain = `<div class="effk chain">${chips.join('<span class="x">×</span>')}<span class="x">=</span>${result}<span class="muted">made</span></div>`;
  }
  let staffWord = plural(roleName(line));
  if (staffCount === 1) {
    staffWord = roleName(line);
  }
  return `<div class="cap"><div class="capbar" aria-hidden="true"><span class="now" style="width:${widthOf(canMakeToday)}%"></span><span class="made" style="width:${widthOf(made)}%"></span></div>
    <div class="capkey"><span><i class="sw made"></i><b>${shortNumber(made)}</b> made</span><span><i class="sw now"></i><b>${shortNumber(canMakeToday)}</b> could make <small>(${staffCount} ${staffWord})</small></span><span><i class="sw max"></i><b>${shortNumber(outputCap)}</b> output cap</span></div>
    ${chain}</div>`;
}

/**
 * A little person, for the supply and demand panel: filled if served, hollow and dashed if turned away.
 *
 * @param {boolean} served - whether they were served
 * @returns {string} the SVG
 */
function personIcon(served) {
  let awayClass = '';
  if (!served) {
    awayClass = ' away';
  }
  return `<svg class="pp${awayClass}" viewBox="0 0 12 18" aria-hidden="true"><circle cx="6" cy="4" r="3"/><path d="M6 7 L6 12 M2 9.5 L10 9.5 M6 12 L2.5 17 M6 12 L9.5 17"/></svg>`;
}

/**
 * Supply and demand over the last full day, drawn: units made (crossed out if wasted) against customers (filled if served, hollow if
 * turned away); for a line that plans each morning, its plan and forecast.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function supplyDemand(line) {
  const product = productOf(line);
  const made = line.made || 0;
  const sold = line.servedT || 0;
  const away = line.unmetT || 0;
  const waste = line.wasteT || 0;
  const biggest = Math.max(made, sold + away);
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
  const unitIconList = [];
  for (let i = 0; i < iconCount(made); i++) {
    let wasteClass = '';
    if (i >= iconCount(made) - iconCount(waste)) {
      wasteClass = ' waste';
    }
    unitIconList.push(`<span class="ui${wasteClass}">${goodIcon(product)}</span>`);
  }
  const people = [];
  for (let i = 0; i < iconCount(sold); i++) {
    people.push(personIcon(true));
  }
  for (let i = 0; i < iconCount(away); i++) {
    people.push(personIcon(false));
  }
  const none = '<span class="muted">—</span>';
  const unitIcons = unitIconList.join('') || none;
  const peopleIcons = people.join('') || none;
  let plan = '';
  if (line.targetStock != null && SHOP_GOODS.includes(product)) {
    plan = `<p class="facts">Had ${shortNumber(line.stockStart || 0)} in stock that morning and made ${shortNumber(line.plan || 0)} through the day towards a target of ${shortNumber(line.targetStock)} (a forecast of ${shortNumber(line.demEMA)} customers, covering demand on ${percentText(line.cr)} of days; leftovers are kept) · ${shortNumber(goodTotal(line.outputStock, product))} kept that night</p>`;
  } else if (line.plan != null && SHOP_GOODS.includes(product)) {
    plan = `<p class="facts">Planned ${shortNumber(line.plan)} that morning from a forecast of ${shortNumber(line.demEMA)} customers, cooked to order · aims to cover demand on ${percentText(line.cr)} of days (its margin)</p>`;
  }
  let wasteText = '';
  if (waste > 0.05) {
    wasteText = ` · <span class="bad">${shortNumber(waste)} wasted</span>`;
  }
  let awayText = '';
  if (away > 0.05) {
    awayText = ` · <span class="bad">${shortNumber(away)} turned away</span>`;
  }
  let perIconText = '';
  if (perIcon > 1) {
    perIconText = ` · each icon = ${perIcon}`;
  }
  return `<h4 class="lh">Supply and demand <small class="muted">yesterday, the last full day${perIconText}</small></h4>
    <div class="sd"><div><div class="sdh">Supply</div><div class="icons">${unitIcons}</div><div class="sdb"><b>${shortNumber(made)}</b> made${wasteText}</div></div>
    <div><div class="sdh">Demand</div><div class="icons">${peopleIcons}</div><div class="sdb"><b>${shortNumber(sold)}</b> served${awayText}</div></div></div>${plan}`;
}

/**
 * A line's workers: a slot for each job up to its crew cap (filled = staff, outline = an open job, red = a job it isn't
 * hiring for), named by the role ("Baristas"); a row per worker (a person, linked to their household's card, with a face
 * for their household's wellbeing); and what each makes a day.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function staffBlock(line) {
  const town = app.town;
  const staff = staffOf(town, line);
  const crewCap = maxWorkersOf(line);
  const wanted = Math.max(line.wanted, staff.length);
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
    const isNew = worker.jobSince != null && town.day - worker.jobSince <= NEW_DAYS;
    let newTag = '';
    if (isNew) {
      newTag = ' <span class="new">new</span>';
    }
    const wellbeing = worker.wb;
    return `<li><span class="face" title="wellbeing ${percentText(wellbeing)}">${face(wellbeing)}</span><span class="nm">${link(worker.id)}${newTag}</span><span class="muted">${money(line.wage)}/day · ${percentText(wellbeing)} wellbeing</span></li>`;
  }).join('');
  const hiringRows = [];
  for (let i = staff.length; i < wanted; i++) {
    hiringRows.push(`<li class="hiring"><span class="face">🪧</span><span class="nm">Now hiring</span><span class="muted">${money(line.wage)}/day</span></li>`);
  }
  const recipe = recipeOf(line);
  let efficiency = line.eff;
  if (efficiency == null) {
    efficiency = 1;
    if (staff.length) {
      efficiency = staff.reduce((total, worker) => total + staffSpeed(worker.wb), 0) / staff.length;
    }
  }
  let perWorker = 0;
  if (recipe.labour > 0) {
    perWorker = efficiency / recipe.labour;
  }
  const product = productOf(line);
  let perWorkerText = '';
  if (staff.length && perWorker) {
    const total = Math.min(staff.length * perWorker, line.profile.maxOutput);
    perWorkerText = `<p class="facts">Each makes <b>${shortNumber(perWorker)}</b> ${plural(GOODS[product].unit)} a day at ${percentText(efficiency)} efficiency (${shortNumber(1 / recipe.labour)} at 100%) · ${staff.length} × ${shortNumber(perWorker)} = <b>${shortNumber(total)}</b> a day</p>`;
  }
  let list = '';
  if (rows || hiringRows.length) {
    list = `<ul class="wk">${rows}${hiringRows.join('')}</ul>`;
  }
  let slotsTitle = `${staff.length} of ${crewCap} possible`;
  if (wanted > staff.length) {
    slotsTitle += `; hiring ${wanted - staff.length}`;
  }
  return `<div class="staff"><span class="lab">👷 ${roleTitle(line)}</span><span class="slots" title="${slotsTitle}">${slots.join('')}</span><b>${staff.length}/${crewCap}</b></div>${inNow(line, staff)}${list}${perWorkerText}`;
}

/**
 * Who of a line's staff is in right now (from where people are on the map), and its opening hours: "In now: 2 of 3
 * staff · open 08:00–20:00".
 *
 * @param {ProductionLine} line - the production line
 * @param {Array<Person>} staff - its staff
 * @returns {string} the HTML
 */
function inNow(line, staff) {
  const town = app.town;
  const hours = openingHours(line);
  const open = `open ${timeOfDayText(hours.open)}–${timeOfDayText(hours.close)}`;
  if (!staff.length) {
    return `<p class="facts">${open}</p>`;
  }
  const present = staffInNow(town, line, staff, town.clock);
  return `<p class="facts">In now: <b>${present}</b> of ${staff.length} staff · ${open}</p>`;
}

/**
 * A line's price, with its trend over 30 days (and what exporting would bring, for an exporter).
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function priceLine(line) {
  const product = productOf(line);
  const history = line.ph || [];
  let monthAgo = line.price;
  if (history.length > 1) {
    monthAgo = history[0];
  }
  const change = line.price / monthAgo - 1;
  let arrow = '<span class="muted" title="steady over 30 days">→</span>';
  if (change >= 0.01) {
    arrow = `<span class="up" title="+${percentText(change)} over 30 days">⇧</span>`;
  } else if (change <= -0.01) {
    arrow = `<span class="dn" title="−${percentText(-change)} over 30 days">⇩</span>`;
  }
  let exportText = '';
  if (isExporter(line)) {
    exportText = ` <span class="muted">· exports at ${priceText(exportPrice(app.town, product, line.quality))}</span>`;
  }
  return `<div class="pline"><span class="lab">Price</span><b>${priceText(line.price)}</b><span>/ ${goodIconWithMark(product, line.quality)}</span>${arrow}${exportText}</div>`;
}

/**
 * A line's ledger for yesterday, from the day's payments and shipments that name it: what it bought (units and $),
 * wages, what it sold (in town or exported), and net. With the split on, each row is split into in-town and outside
 * trade.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineLedger(line) {
  const town = app.town;
  const product = productOf(line);
  const moneyIn = {};
  const moneyOut = {};
  /**
   * Adds a payment to a side of the ledger, by category and by whether the other party is the outside world.
   *
   * @param {object} side - moneyIn or moneyOut
   * @param {string} category - what the money was for
   * @param {string} otherId - the other party's id
   * @param {number} amount - in $
   * @returns {void}
   */
  function addMoney(side, category, otherId, amount) {
    if (!side[category]) {
      side[category] = { town: 0, world: 0 };
    }
    if (otherId === 'world') {
      side[category].world += amount;
    } else {
      side[category].town += amount;
    }
  }
  for (const transfer of town.lastDayTransfers || []) {
    if (transfer.from === line.id) {
      addMoney(moneyOut, transfer.cat, transfer.to, transfer.amt);
    }
    if (transfer.to === line.id) {
      addMoney(moneyIn, transfer.cat, transfer.from, transfer.amt);
    }
  }
  const unitsIn = {};
  const unitsOut = { town: 0, world: 0 };
  for (const shipment of town.lastDayGoods || []) {
    if (shipment.good === 'labour') {
      continue;
    }
    let side = 'town';
    if (shipment.to === line.id) {
      if (!unitsIn[shipment.good]) {
        unitsIn[shipment.good] = { town: 0, world: 0 };
      }
      if (shipment.from === 'world') {
        side = 'world';
      }
      unitsIn[shipment.good][side] += shipment.units;
    }
    if (shipment.from === line.id && shipment.good === product) {
      side = 'town';
      if (shipment.to === 'world') {
        side = 'world';
      }
      unitsOut[side] += shipment.units;
    }
  }
  /**
   * Both sides of trade added together.
   *
   * @param {{town: number, world: number}|undefined} entry - one row's split
   * @returns {number} the total
   */
  function total(entry) {
    if (!entry) {
      return 0;
    }
    return entry.town + entry.world;
  }
  /**
   * A split row: units @ the average price, and the money, for one side of trade.
   *
   * @param {number} units - units traded on this side
   * @param {number} amount - money, in $
   * @param {string} label - 'in town', 'from outside' or 'exported'
   * @returns {string} the row, or '' if there was nothing
   */
  function splitRow(units, amount, label) {
    if (!(units > 0.005 || amount > 0.005)) {
      return '';
    }
    let averagePrice = 0;
    if (units > 0) {
      averagePrice = amount / units;
    }
    return `<tr class="sub"><td></td><td>${shortNumber(units)} @ ${priceText(averagePrice)} <span class="muted">${label}</span></td><td class="num">${money(amount)}</td></tr>`;
  }
  const rows = [];
  let spent = 0;
  // power and water come through the building's meter, bought by the business: the line's share by use
  for (const good in line.meterT || {}) {
    const meter = line.meterT[good];
    unitsIn[good] = { town: meter.local, world: meter.billed - meter.local };
    moneyOut[good] = { town: meter.localCost, world: meter.cost - meter.localCost };
  }
  for (const good of Object.keys(recipeOf(line).inputs)) {
    const units = unitsIn[good] || { town: 0, world: 0 };
    const paid = moneyOut[good] || { town: 0, world: 0 };
    if (total(paid) < 0.005 && !(total(units) > 0)) {
      continue;
    }
    spent += total(paid);
    let label = '';
    if (!rows.length) {
      label = 'bought';
    }
    rows.push(`<tr><td>${label}</td><td>${goodIconWithMark(good, null)} ${unitsOf(total(units), good)}</td><td class="num">−${money(total(paid))}</td></tr>`);
    if (splitLedger) {
      rows.push(splitRow(units.town, paid.town, 'in town'));
      rows.push(splitRow(units.world, paid.world, 'from outside'));
    }
  }
  const wages = total(moneyOut.wages);
  if (wages > 0) {
    rows.push(`<tr><td>wages</td><td>👷 ${staffOf(town, line).length}</td><td class="num">−${money(wages)}</td></tr>`);
  }
  const sales = moneyIn[product] || { town: 0, world: 0 };
  let wasteText = '';
  if ((line.wasteT || 0) > 0.05) {
    wasteText = ` <span class="bad">· ${shortNumber(line.wasteT)} wasted</span>`;
  }
  let splitText = '';
  if (!splitLedger && unitsOut.world > 0.05) {
    splitText = ` <span class="muted">(${shortNumber(unitsOut.town)} in town, ${shortNumber(unitsOut.world)} exported)</span>`;
  }
  rows.push(`<tr><td>sold</td><td>${goodIconWithMark(product, line.quality)} ${unitsOf(total(unitsOut), product)}${wasteText}${splitText}</td><td class="num">+${money(total(sales))}</td></tr>`);
  if (splitLedger) {
    rows.push(splitRow(unitsOut.town, sales.town, 'in town'));
    rows.push(splitRow(unitsOut.world, sales.world, 'exported'));
  }
  const net = total(sales) - wages - spent;
  rows.push(`<tr class="net"><td>net</td><td></td><td class="num">${signedMoney(net)}</td></tr>`);
  // a one-line business has no separate business ledger: its owner's side goes here
  if (line.business.lines.length === 1) {
    rows.push(...ownerRows(line.business, net));
  }
  let toggleArrow = '▸';
  if (splitLedger) {
    toggleArrow = '▾';
  }
  return `<h4 class="lh">Yesterday <button class="tgl" data-split aria-pressed="${splitLedger}">${toggleArrow} in town / outside</button></h4><table class="ledger">${rows.filter(Boolean).join('')}</table>`;
}

/**
 * What a business's owner took out and anyone paid in yesterday (dividends; investment or debts paid), from the
 * business's own flows. Production lines never pay or receive these, so they're not in any line's ledger.
 *
 * @param {Business} business - the business
 * @returns {{dividends: number, paidIn: number}} yesterday's amounts, in $
 */
function ownerMoneyYesterday(business) {
  const moneyIn = business.yIn || {};
  const moneyOut = business.yOut || {};
  return {
    dividends: flowSum(moneyOut, category => category === 'dividends'),
    paidIn: flowSum(moneyIn, category => !GOODS[category]),
  };
}

/**
 * Ledger rows for the owner's side of yesterday: dividends out, investment or debts paid in, and what was kept.
 *
 * @param {Business} business - the business
 * @param {number} beforeOwner - the business's net from its lines yesterday, in $
 * @returns {Array<string>} table rows
 */
function ownerRows(business, beforeOwner) {
  const { dividends, paidIn } = ownerMoneyYesterday(business);
  const rows = [];
  if (dividends < 0.005 && paidIn < 0.005) {
    return rows;
  }
  let owner = link(business.owner);
  if (business.owner === 'world') {
    owner = '🌍 outside';
  }
  if (dividends > 0.005) {
    rows.push(`<tr><td>to the owner</td><td>${owner}</td><td class="num">−${money(dividends)}</td></tr>`);
  }
  if (paidIn > 0.005) {
    rows.push(`<tr><td>paid in</td><td class="muted">investment, debts</td><td class="num">+${money(paidIn)}</td></tr>`);
  }
  rows.push(`<tr class="net"><td>kept</td><td></td><td class="num">${signedMoney(beforeOwner - dividends + paidIn)}</td></tr>`);
  return rows;
}

/**
 * A production line's net for yesterday: everything paid to it minus everything it paid.
 *
 * @param {ProductionLine} line - the production line
 * @returns {number} in $
 */
function lineNetYesterday(line) {
  let net = 0;
  for (const transfer of app.town.lastDayTransfers || []) {
    if (transfer.to === line.id) {
      net += transfer.amt;
    }
    if (transfer.from === line.id) {
      net -= transfer.amt;
    }
  }
  return net;
}

/**
 * The business's money: cash, profit and what goes to the owner (30-day averages). A business with several lines
 * also gets yesterday in one row per line plus the owner's side; the goods, wages and inputs are in each line's own
 * ledger. A one-line business shows just that line's ledger (with the owner's side added), so nothing is shown twice.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function moneyBlock(business) {
  const dividendsAverage = flowSum(business.outE, category => category === 'dividends');
  let cashTone = '';
  if (business.cash < 0) {
    cashTone = 'bad';
  }
  let html = `<h3>Money</h3>` + tiles([
    [money(business.cash), 'cash on hand', cashTone],
    [signedMoney(business.profitEMA), 'profit a day (30 days)'],
    [money(dividendsAverage), 'a day to the owner'],
  ]);
  if (business.lines.length === 1) {
    return html;
  }
  const rows = [];
  let fromLines = 0;
  for (const line of business.lines) {
    const net = lineNetYesterday(line);
    fromLines += net;
    let label = '';
    if (!rows.length) {
      label = 'lines';
    }
    rows.push(`<tr><td>${label}</td><td>${goodIcon(productOf(line))} ${line.profile.label}</td><td class="num">${signedMoney(net)}</td></tr>`);
  }
  rows.push(`<tr class="net"><td>net</td><td></td><td class="num">${signedMoney(fromLines)}</td></tr>`);
  rows.push(...ownerRows(business, fromLines));
  html += `<h4 class="lh">Yesterday</h4><table class="ledger">${rows.join('')}</table>`;
  return html;
}

/**
 * A production line's heading: its product's icon, its name, what it makes, its crew cap and its output cap.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineHeading(line) {
  const product = productOf(line);
  const added = propertiesLabel(line.adds);
  let makes = GOODS[product].label.toLowerCase();
  if (added) {
    makes = added + ' ' + makes;
  }
  return `<h3>${goodIcon(product)} ${line.profile.label} <small class="muted">${makes} · crew cap ${maxWorkersOf(line)} · output cap ${shortNumber(line.profile.maxOutput)} a day</small></h3>`;
}

/**
 * One section per production line, each headed by the line's name, for the tabs that show something per line.
 *
 * @param {Business} business - the business
 * @param {function(ProductionLine): string} renderLine - draws one line's part of the tab
 * @returns {string} the HTML
 */
function lineSections(business, renderLine) {
  const sections = business.lines.map(function (line) {
    return `<section class="lineblock">${lineHeading(line)}${renderLine(line)}</section>`;
  });
  return sections.join('');
}

/**
 * A row per production line: what it makes, how much it made today, its price and its profit a day (30-day average).
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function lineSummary(business) {
  const town = app.town;
  const rows = business.lines.map(function (line) {
    const product = productOf(line);
    const profit = line.profitEMA || 0;
    let profitClass = 'num';
    if (profit < 0) {
      profitClass = 'num bad';
    }
    const madeSoFar = madeSoFarAt(town, line, town.clock) ?? 0;
    return `<tr><td>${goodIcon(product)} ${line.profile.label}</td><td class="num">${shortNumber(madeSoFar)}</td><td class="num">${priceText(line.price)}</td><td class="${profitClass}">${signedMoney(profit)}</td></tr>`;
  });
  return `<table class="grid lines"><tr><th>Line</th><th class="num" title="Made so far today, at ${timeOfDayText(town.clock)}">made so far today</th><th class="num">price</th><th class="num" title="30-day average">profit a day</th></tr>${rows.join('')}</table>`;
}

/**
 * Each production line's status sentence (hiring, sold out, idle and why), named by the line when there are several.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function lineStatuses(business) {
  let html = '';
  for (const line of business.lines) {
    const [tone, text] = lineStatus(lastDayOf(line));
    if (!text) {
      continue;
    }
    let named = text;
    if (business.lines.length > 1) {
      named = `<b>${line.profile.label}:</b> ${text}`;
    }
    html += statusLine(tone, named);
  }
  return html;
}

/**
 * A business's Overview tab: its status, a row per line with each line's status, and its decision log.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function businessOverview(business) {
  const [tone, text] = businessStatus(business);
  return statusLine(tone, text) + lineSummary(business) + lineStatuses(business)
    + `<h3>Log</h3>` + decisionList(business)
    + `<p class="debug"><button data-dbg="close" data-id="${business.id}">Debug: force close</button></p>`;
}

/**
 * Who is visiting a business right now (from where people are on the map): one row per person in having lunch or
 * shopping, with what they're doing (queueing to be served, or being served); then who is waiting elsewhere for room.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function visitorsNow(business) {
  const town = app.town;
  const rows = [];
  for (const person of people(town)) {
    const position = personPosition(town, person, town.clock);
    if (position.moving || position.place !== business.id || position.activity === 'working' || position.activity === 'waiting') {
      continue;
    }
    rows.push(`<li><span class="face">🧑</span><span class="nm">${link(person.id)}</span><span class="muted">${activityText(town, position)}</span></li>`);
  }
  const waitingRows = [];
  for (const line of business.lines) {
    for (const personId of lineVisitors(town, line.id, town.clock).waiting) {
      const person = town.byId[personId];
      if (!person) continue;
      const position = personPosition(town, person, town.clock);
      const since = tripOf(town, personId);
      let sinceText = '';
      if (since && since.waitingSince !== null) {
        sinceText = ` for ${Math.round(town.clock - since.waitingSince)} minutes`;
      }
      waitingRows.push(`<li><span class="face">⏳</span><span class="nm">${link(personId)}</span><span class="muted">waiting at ${nameOf(position.at)}${sinceText}: full here</span></li>`);
    }
  }
  let html = `<h3>Visitors <small class="muted">in now: ${rows.length}</small></h3>`;
  if (rows.length) {
    html += `<ul class="wk">${rows.join('')}</ul>`;
  } else {
    html += `<p class="facts">Nobody is visiting right now.</p>`;
  }
  if (waitingRows.length) {
    html += `<h3>Waiting for room <small class="muted">${waitingRows.length}, at home or elsewhere</small></h3><ul class="wk">${waitingRows.join('')}</ul>`;
  }
  return html;
}

/**
 * A line's room for customers (step 2c-3): its space and its service rate, and how many are in, queueing, on their way
 * (they count against the room) and waiting for room right now. Fullness only changes when people come, never what
 * they buy.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML ('' for a line customers don't come to)
 */
function lineCapacity(line) {
  const town = app.town;
  const capacity = serviceCapacity(town, line);
  if (!capacity) {
    return '';
  }
  const visitors = lineVisitors(town, line.id, town.clock);
  const inside = visitors.inside.length + visitors.queueing.length;
  const staff = staffOf(town, line).length;
  const rateText = `${shortNumber(capacity.perHour)} an hour (${Math.max(1, staff)} staff × ${percentText(Math.max(0.05, line.eff || 1))} ÷ ${line.profile.minutesPerCustomer} minutes a customer)`;
  let tone = '';
  if (inside >= capacity.space || visitors.waiting.length) {
    tone = ' class="bad"';
  }
  return `<p class="facts">Room: <b${tone}>${inside}</b> of ${capacity.space} in · ${visitors.queueing.length} queueing · ${visitors.coming.length} on their way · ${visitors.waiting.length} waiting for room · serves ${rateText}</p>`;
}

/**
 * A line's customers so far today: how much it has sold, and how much customers wanted but couldn't get.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function customersToday(line) {
  const sold = line.servedT || 0;
  const away = line.unmetT || 0;
  let awayText = '';
  if (away > 0.05) {
    awayText = ` · <span class="bad">${shortNumber(away)} turned away</span>`;
  }
  return `<p class="facts">Customers so far today: <b>${shortNumber(sold)}</b> served${awayText}</p>`;
}

/**
 * A line's day so far, at the clock's time: what it has made (of what it means to make today), sold and turned away,
 * and what a shop selling from stock holds now. It makes at a steady rate through its opening hours; a kitchen or
 * coffee bar cooks to order up to its morning plan.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function todaySoFar(line) {
  const town = app.town;
  const product = productOf(line);
  const hours = openingHours(line);
  const hoursText = `open ${timeOfDayText(hours.open)}–${timeOfDayText(hours.close)}`;
  const made = madeSoFarAt(town, line, town.clock);
  if (made === null) {
    return `<p class="facts"><b>Today so far:</b> nothing yet; it opened after this morning's rollover and starts tomorrow (${hoursText}).</p>`;
  }
  const parts = [];
  if (cooksToOrder(line)) {
    parts.push(`cooked <b>${shortNumber(made)}</b> to order of ${shortNumber(line.plan || 0)} planned`);
  } else if (isUtility(line)) {
    parts.push(`supplied <b>${unitsOf(line.servedT || 0, product)}</b> through the network`);
  } else {
    parts.push(`made <b>${unitsOf(made, product)}</b> of ${shortNumber(line.makeTarget || 0)}`);
  }
  if (!isUtility(line)) {
    parts.push(`sold <b>${shortNumber(line.servedT || 0)}</b>`);
  }
  if ((line.unmetT || 0) > 0.05) {
    parts.push(`<span class="bad">${shortNumber(line.unmetT)} turned away</span>`);
  }
  if (sellsFromStock(line)) {
    parts.push(`<b>${shortNumber(stockAt(town, line, town.clock))}</b> in stock now`);
  }
  return `<p class="facts"><b>Today so far</b> <small class="muted">(${timeOfDayText(town.clock)}, ${hoursText})</small>: ${parts.join(' · ')}</p>`;
}

/**
 * One line's part of the Workers + Visitors tab: its staff (and open jobs), its customers today, and the debug button
 * that spawns a worker for it.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineWorkers(line) {
  return staffBlock(line) + lineCapacity(line) + customersToday(line)
    + `<p class="debug"><button data-dbg="addWorker" data-id="${line.id}">Debug: spawn a ${roleName(line)}</button></p>`;
}

/**
 * One line's part of the Production tab: its day so far, then its last full day: its recipe drawn (efficiency and
 * capacity) and its supply and demand.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineProduction(line) {
  const lastDay = lastDayOf(line);
  return todaySoFar(line) + recipeFlow(lastDay) + supplyDemand(lastDay);
}

/**
 * One line's part of the Finances tab: its price and yesterday's ledger.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function lineFinances(line) {
  return priceLine(line) + lineLedger(lastDayOf(line));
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
 * quality it holds, with its chip and units (a good without a quality has no rows of its own).
 *
 * @param {string} label - the HTML for the total row's name, e.g. a good's badge and name
 * @param {string} title - a hover title for the total row
 * @param {Array<{good: string, quality: string|null, units: number}>} held - what it holds, one entry per good and
 *   quality, in the order to show
 * @param {number} cap - the most it can hold
 * @param {Object<string, string>} notes - a few words to show under a quality's row, by quality ('' for none)
 * @returns {string} the HTML rows
 */
function storeRows(label, title, held, cap, notes) {
  let total = 0;
  for (const part of held) {
    total += part.units;
  }
  const rows = [`<tr><td title="${title}">${label}</td><td class="num">${stockLevel(total, cap)}</td></tr>`];
  const goods = [];
  for (const part of held) {
    if (!goods.includes(part.good)) {
      goods.push(part.good);
    }
  }
  for (const part of held) {
    if (!part.quality) {
      continue;
    }
    let name = qualityChip(part.quality);
    if (goods.length > 1) {
      name += ` ${GOODS[part.good].label.toLowerCase()}`;
    }
    rows.push(`<tr class="kq"><td>${name}</td><td class="num">${unitsOf(part.units, part.good)}</td></tr>`);
    if (notes[part.quality]) {
      rows.push(`<tr class="kq note"><td colspan="2">${notes[part.quality]}</td></tr>`);
    }
  }
  return rows.join('');
}

// how long after a change of quality its card still says what was thrown away, in days
const QUALITY_CHANGE_NOTE_DAYS = 30;

/**
 * What a line threw away at its business's last change of quality (step 2c-4a: all its stock, output and input, a cost
 * of the upgrade), for its card while it is recent: "Thrown away on day 42 at 14:30, when it changed to Good: 8
 * Standard bags of groceries, 3.25 Standard baskets of produce". Empty if there was no change lately.
 *
 * @param {ProductionLine} line - the production line
 * @returns {string} the HTML
 */
function qualityChangeLossText(line) {
  const loss = line.qualityChangeLoss;
  if (!loss || app.town.day - loss.day > QUALITY_CHANGE_NOTE_DAYS) {
    return '';
  }
  const when = `on day ${loss.day} at ${timeOfDayText(loss.clock)}, when it changed to ${qualityName(loss.to)}`;
  if (!loss.parts.length) {
    return `<p class="facts">It held no stock ${when}, so nothing was thrown away.</p>`;
  }
  const items = loss.parts.map(function (part) {
    const quality = part.quality ? `${qualityName(part.quality)} ` : '';
    let kind = '';
    if (part.input) {
      kind = ' (input)';
    }
    return `${unitsOf(part.units, part.good)} of ${quality}${GOODS[part.good].label.toLowerCase()}${kind}`;
  });
  return `<p class="facts bad">Thrown away ${when}: ${items.join(', ')}. A change of quality throws away all its stock, output and input: a cost of the upgrade.</p>`;
}

/**
 * One line's part of the Store / Stockpile tab: what it holds now (its output, which a grocery sells from and fills
 * through the day, and each storable input, against its storage caps: services are never kept), then its last full
 * day's goods in and out: delivered (by good and quality; power and water as its share of the building's meter,
 * billed in whole units), made, sold, and anything thrown away.
 *
 * @param {ProductionLine} liveLine - the production line
 * @returns {string} the HTML
 */
function lineStock(liveLine) {
  const town = app.town;
  const line = lastDayOf(liveLine);
  const product = productOf(line);
  const recipe = recipeOf(line);

  // what it holds now: each storable good against its cap, one row for each quality
  const kept = [];
  if (isStorable(product)) {
    const held = stockByQualityAt(town, liveLine, town.clock);
    const label = `${goodBadge(product, null)} ${GOODS[product].label}`;
    const title = 'What it made and hasn’t sold yet';
    kept.push(storeRows(label, title, held.map(part => ({ good: product, ...part })), storageCap(line.profile, product), {}));
  }
  for (const good of Object.keys(recipe.inputs)) {
    if (!isStorable(good)) {
      continue;
    }
    const held = listByQuality(liveLine.inputStock, good).map(part => ({ good, ...part }));
    const label = `${goodBadge(good, null)} ${GOODS[good].label} <small class="muted">(input)</small>`;
    const title = 'Input: whole units are bought, and what isn’t used is kept';
    kept.push(storeRows(label, title, held, storageCap(line.profile, good), {}));
  }
  let keptHtml = `<p class="facts">Keeps nothing overnight: <span class="gb service"><span class="gbi">${goodIcon(product)}</span></span> ${GOODS[product].label.toLowerCase()} is a service, made and used the same day.</p>`;
  if (kept.length) {
    keptHtml = `<table class="ledger kept">${kept.join('')}</table>`;
  }
  keptHtml += qualityChangeLossText(liveLine);

  // the last full day: deliveries (power and water through the building's meter), made, sold, thrown away
  const delivered = {};
  const order = [];
  for (const shipment of town.lastDayGoods || []) {
    if (shipment.to !== line.id || shipment.good === 'labour') {
      continue;
    }
    const key = shipment.good + '|' + (shipment.quality || '');
    if (!delivered[key]) {
      delivered[key] = { good: shipment.good, quality: shipment.quality || null, units: 0 };
      order.push(key);
    }
    delivered[key].units += shipment.units;
  }
  const rows = [];
  for (const key of order) {
    const entry = delivered[key];
    let label = '';
    if (!rows.length) {
      label = 'delivered';
    }
    rows.push(`<tr><td>${label}</td><td>${goodBadge(entry.good, entry.quality)} ${goodName(entry.good, entry.quality)}</td><td class="num">${unitsOf(entry.units, entry.good)}</td></tr>`);
  }
  for (const good in line.meterT || {}) {
    const meter = line.meterT[good];
    if (meter.billed <= 1e-9) {
      continue;
    }
    let label = '';
    if (!rows.length) {
      label = 'delivered';
    }
    const title = `Its share of the building's meter, billed in whole units once a day: ${meterNumber(meter.used)} used of ${meterNumber(meter.billed)} billed`;
    rows.push(`<tr><td>${label}</td><td title="${title}">${goodBadge(good, null)} ${GOODS[good].label} <small class="muted">${meterNumber(meter.used)} used</small></td><td class="num">${meterNumber(meter.billed)} billed</td></tr>`);
  }
  if (!rows.length) {
    rows.push(`<tr><td>delivered</td><td class="muted">nothing</td><td></td></tr>`);
  }
  const made = line.made || 0;
  const sold = line.servedT || 0;
  const waste = line.wasteT || 0;
  const madeQuality = line.madeQuality === undefined ? line.quality : line.madeQuality;
  rows.push(`<tr><td>made</td><td>${goodBadge(product, madeQuality)} ${goodName(product, madeQuality)}</td><td class="num">${unitsOf(made, product)}</td></tr>`);
  rows.push(`<tr><td>sold</td><td></td><td class="num">${unitsOf(sold, product)}</td></tr>`);
  if (waste > 0.05) {
    let why = 'unsold at closing';
    if (isStorable(product)) {
      why = 'over its storage cap';
    }
    rows.push(`<tr><td>thrown away</td><td class="bad">${why}</td><td class="num bad">${unitsOf(waste, product)}</td></tr>`);
  }
  if ((line.partLostT || 0) > 0.005) {
    rows.push(`<tr><td>lost</td><td class="bad">part-made at closing</td><td class="num bad">${shortNumber(line.partLostT)}</td></tr>`);
  }
  for (const good in line.inputWasteT || {}) {
    if (line.inputWasteT[good] > 0.005) {
      rows.push(`<tr><td>thrown away</td><td class="bad">${GOODS[good].label.toLowerCase()} over its storage cap</td><td class="num bad">${unitsOf(line.inputWasteT[good], good)}</td></tr>`);
    }
  }
  return `<h4 class="lh">In stock now <small class="muted">${timeOfDayText(town.clock)}</small></h4>${keptHtml}${lineDeliveries(liveLine)}<h4 class="lh">Yesterday <small class="muted">the last full day</small></h4><table class="ledger stock">${rows.join('')}</table>`;
}

/**
 * A clock reading as a time of day, with "tomorrow" or "yesterday" when it falls on another day than today's.
 *
 * @param {number} clock - the clock reading
 * @returns {string} e.g. '13:00', '08:00 tomorrow'
 */
function dayTimeText(clock) {
  const town = app.town;
  const today = Math.floor(town.clock / 1440);
  const day = Math.floor(clock / 1440);
  let text = timeOfDayText(clock);
  if (day > today) {
    text += ' tomorrow';
  } else if (day < today) {
    text += ' yesterday';
  }
  return text;
}

/**
 * One delivery's load, in plain words: "60 baskets of Standard produce".
 *
 * @param {object} delivery - the delivery (deliveries.js)
 * @param {number} units - how many units to say
 * @returns {string} the HTML
 */
function deliveryLoad(delivery, units) {
  return `${goodBadge(delivery.good, delivery.quality)} ${unitsOf(units, delivery.good)} of ${goodName(delivery.good, delivery.quality)}`;
}

/**
 * What a delivery on its way to a line is doing now, in plain words.
 *
 * @param {object} delivery - the delivery
 * @returns {string} e.g. 'the van from Hill Farm left at 13:00, there in a few minutes' or 'waiting for Hill Farm to
 *   have them (ordered at 03:00)'
 */
function comingText(delivery) {
  const town = app.town;
  const from = vanPlaceName(town, delivery.from);
  if (delivery.status === 'waiting' && delivery.seller === 'world') {
    const leaves = delivery.placedAt + SETTINGS.deliveries.importLeadMinutes;
    return `the outside world’s van leaves the road out at ${dayTimeText(leaves)} · ordered at ${dayTimeText(delivery.placedAt)}`;
  }
  if (delivery.status === 'waiting') {
    return `waiting for ${from} to have them · ordered at ${dayTimeText(delivery.placedAt)}`;
  }
  return `the van from ${from} left at ${dayTimeText(delivery.setOffAt)}, there in a few minutes`;
}

/**
 * How a delivery that came went, in plain words: how long it took from the order and its score (for information), and
 * anything not sent.
 *
 * @param {object} delivery - the delivery
 * @returns {string} e.g. 'took 10 h 1 min from the order · score 81%', 'nothing came: paid back'
 */
function receivedText(delivery) {
  const town = app.town;
  const parts = [];
  if (delivery.status === 'cancelled') {
    parts.push(`<span class="bad">nothing came: ${vanPlaceName(town, delivery.from)} ran short and paid it back</span>`);
  } else {
    parts.push(`took ${minutesText(delivery.duration || 0)} from the order · score ${percentText(delivery.score ?? 1)}`);
    if (delivery.refunded > 0) {
      parts.push(`<span class="bad">${shortNumber(delivery.refunded)} short, paid back</span>`);
    }
  }
  return parts.join(' · ');
}

/**
 * The name of an input a line ran out of, in lower case, or 'its inputs' if it isn't known.
 *
 * @param {string|null} good - the good, e.g. 'produce'
 * @returns {string} e.g. 'produce'
 */
function inputName(good) {
  if (good && GOODS[good]) {
    return GOODS[good].label.toLowerCase();
  }
  return 'its inputs';
}

/**
 * A stall in plain words: "Waited 2 h for produce: the van from Hill Farm left at 13:00".
 *
 * @param {{from: number, to: number, good: string, delivery: string|null}} stall - the stall
 * @returns {string} the HTML
 */
function stallText(stall) {
  const town = app.town;
  const good = inputName(stall.good);
  const waited = minutesText(stall.to - stall.from);
  let delivery = null;
  if (stall.delivery) {
    delivery = deliveriesOf(town).byId[stall.delivery];
  }
  if (delivery && delivery.setOffAt !== null) {
    return `Waited ${waited} for ${good} (from ${timeOfDayText(stall.from)}): the van from ${vanPlaceName(town, delivery.from)} left at ${timeOfDayText(delivery.setOffAt)}`;
  }
  return `Ran out of ${good} at ${timeOfDayText(stall.from)} and waited ${waited}, until it shut`;
}

/**
 * A line's deliveries on the Store / Stockpile tab (step 2c-4b): for a line that buys inputs, the days of them it aims
 * to keep and has on hand, any stall today, what's on the way, what came today, and how its suppliers' deliveries have
 * been; for a seller, the vans it sent today.
 *
 * @param {ProductionLine} line - the production line (live)
 * @returns {string} the HTML ('' if it neither orders nor sends anything)
 */
function lineDeliveries(line) {
  const town = app.town;
  const mine = deliveriesFor(town, line);
  const parts = [];
  const plannedUse = line.plannedUseT || {};
  const buysInputs = Object.keys(plannedUse).length > 0 || mine.coming.length > 0 || mine.received.length > 0;
  if (buysInputs) {
    const cover = coverDaysOf(line);
    const onHand = [];
    for (const good in plannedUse) {
      if (plannedUse[good] <= 1e-9) {
        continue;
      }
      const days = goodTotal(line.inputStock, good) / plannedUse[good];
      onHand.push(`${goodIcon(good)} ${shortNumber(days)} days of ${GOODS[good].label.toLowerCase()} on hand`);
    }
    const coverRule = SETTINGS.deliveries.cover;
    const coverNote = ` (up ${shortNumber(coverRule.riseAfterShortage)} after a day with a stall or a short delivery, easing back towards ${shortNumber(coverRule.from)} on calm days)`;
    parts.push(`<p class="facts">Aims to keep <b>${shortNumber(cover)} days</b> of inputs${coverNote}, up to its storage cap. ${onHand.join(' · ')}</p>`);
    const stalls = [...(line.stallsT || [])];
    if (line.stalledSince !== null && line.stalledSince !== undefined && line.plannedDay === town.day) {
      const good = inputName(line.stalledFor);
      parts.push(statusLine('bad', `Waiting for ${good} since ${timeOfDayText(line.stalledSince)}: it has nothing to work with until the van comes`));
    }
    if (line.plannedDay === town.day) {
      for (const stall of stalls) {
        parts.push(statusLine('warn', stallText(stall)));
      }
    }
    const rows = [];
    for (const delivery of mine.coming) {
      rows.push(`<tr><td>on the way</td><td>${deliveryLoad(delivery, delivery.units)}<br><small class="muted">${comingText(delivery)}</small></td></tr>`);
    }
    for (const delivery of mine.received) {
      let when = '';
      if (delivery.arriveAt !== null) {
        when = ` at ${dayTimeText(delivery.arriveAt)}`;
      }
      rows.push(`<tr><td>came</td><td>${deliveryLoad(delivery, delivery.sent)} from ${vanPlaceName(town, delivery.from)}${when}<br><small class="muted">${receivedText(delivery)}</small></td></tr>`);
    }
    if (rows.length) {
      const satisfaction = SETTINGS.deliveries.satisfaction;
      parts.push(`<table class="ledger deliveries" title="Each delivery scores e^(−minutes from the order to the van arriving ÷ ${satisfaction.durationScaleMinutes}) × the share that came, for information only: it buys from the best value every day">${rows.join('')}</table>`);
    } else {
      parts.push('<p class="facts muted">No deliveries today: what it holds covers today.</p>');
    }
  }
  if (mine.sent.length) {
    const rows = mine.sent.map(function (delivery) {
      let to = `to ${vanPlaceName(town, delivery.to)}`;
      if (delivery.kind === 'export') {
        to = 'to the road out (exports)';
      }
      let when = '';
      if (delivery.setOffAt !== null) {
        when = ` at ${dayTimeText(delivery.setOffAt)}`;
      }
      let note = '';
      if (delivery.refunded > 0) {
        note = ` <small class="bad">${shortNumber(delivery.refunded)} short, paid back</small>`;
      }
      return `<tr><td>sent</td><td>${deliveryLoad(delivery, delivery.sent)} ${to}${when}${note}</td></tr>`;
    });
    parts.push(`<h4 class="lh">Vans sent today</h4><table class="ledger deliveries">${rows.join('')}</table>`);
  }
  if (!parts.length) {
    return '';
  }
  if (buysInputs) {
    return `<h4 class="lh">Deliveries <small class="muted">ordered each morning, paid when ordered, usable once the van comes</small></h4>${parts.join('')}`;
  }
  return parts.join('');
}

/**
 * A business's Store / Stockpile tab: a plain note on what's kept, then each line's stock and today's goods.
 *
 * @param {Business} business - the business
 * @returns {string} the HTML
 */
function businessStock(business) {
  const note = '<p class="facts">Goods are bought, made and sold in whole units, and made at a steady rate through each line’s opening hours, from the inputs on hand. Inputs are ordered each morning and paid for then; the seller’s van brings them once it has them, and a line that runs out first waits for the van. Storable goods are kept up to each line’s storage cap; anything over it is thrown away at night. <span class="gb service"><span class="gbi">⚡</span></span> Services are used when bought, so they’re never stored: power and water come through one meter for the building, billed in whole units.</p>';
  return note + lineSections(business, lineStock);
}

/**
 * A business's view: a header (name, kind, quality, owner, opened or age), then its tabs: Overview, Workers +
 * Visitors, Production, Finances and Store / Stockpile. A closed business shows just its status and log.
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
  // the day it opened (worked out from its age if it wasn't recorded)
  let openedDay = business.openedOnDay;
  if (openedDay == null) {
    openedDay = town.day - (business.age || 0);
  }
  let opened = `open ${town.day - openedDay} days`;
  if (openedDay > 0) {
    opened = `opened on day ${openedDay}`;
  }
  let openText = 'closed';
  if (business.open) {
    openText = opened;
  }
  let header = `<h2><span class="em">${business.emoji}</span>${business.name} ${qualityChip(business.quality)}</h2>`;
  header += `<p class="sub">${entry.label} · owned by ${owner} · ${openText} · opened with ${money(business.openingCost)}</p>`;
  if (!business.open) {
    const [tone, text] = businessStatus(business);
    return header + statusLine(tone, text) + `<h3>Log</h3>` + decisionList(business);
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
        return visitorsNow(business) + lineSections(business, lineWorkers);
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
      label: 'Store / Stockpile',
      render: function () {
        return businessStock(business);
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
 * Where a household's money goes, over 30 days: one bar, a segment per kind of spending (and what's left over, saved).
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function moneyBar(household) {
  const earn = flowSum(household.inE, category => ['wages', 'dividends', 'shelter'].includes(category));
  const parts = SPEND_KINDS.map(kind => ({ key: kind.key, icon: kind.icon, color: kind.color, value: flowSum(household.outE, kind.test) }));
  let spent = 0;
  for (const part of parts) {
    spent += part.value;
  }
  const saved = Math.max(0, earn - spent);
  const total = Math.max(earn, spent, 1e-9);
  const segments = parts.filter(part => part.value > 0.05);
  if (saved > 0.05) {
    segments.push({ key: 'saved', icon: '🏦', color: 'var(--good)', value: saved });
  }
  const bar = segments.map(part => `<span style="width:${part.value / total * 100}%;background:${part.color}" title="${part.key}: ${money(part.value)} a day"></span>`).join('');
  const key = segments.map(part => `<span>${part.icon} <b>${money(part.value)}</b> ${part.key}</span>`).join('');
  const profitsAndRent = flowSum(household.inE, category => category === 'dividends' || category === 'shelter');
  let earnsText = `Earns ${money(earn)} a day`;
  if (profitsAndRent >= 0.5) {
    const wage = flowSum(household.inE, category => category === 'wages');
    earnsText += ` (wage ${money(wage)}, profits and rent ${money(profitsAndRent)})`;
  }
  if (spent > earn + 0.5) {
    earnsText += ` · spending ${money(spent - earn)} a day more than it earns`;
  }
  return `<h3>Where the money goes <small class="muted">30-day average, a day</small></h3>
    <div class="mbar">${bar}</div>
    <div class="capkey">${key}</div>
    <p class="facts">${earnsText}</p>`;
}

/**
 * A household's day, line by line: money in and out, with who and how many units. Repeated labels are shown once.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function householdLedger(household) {
  const town = app.town;
  const moneyIn = household.yIn || {};
  const moneyOut = household.yOut || {};
  const units = {};
  for (const shipment of town.lastDayGoods || []) {
    if (shipment.to === household.id && shipment.good !== 'labour') {
      const key = shipment.good + '|' + shipment.from;
      units[key] = (units[key] || 0) + shipment.units;
    }
  }
  /**
   * The payments in one category, by the other party.
   *
   * @param {Object<string, number>} flows - yesterday's flows in or out
   * @param {string} category - e.g. 'wages'
   * @returns {Array<Array>} [otherId, amount] pairs
   */
  function byParty(flows, category) {
    const entries = Object.entries(flows).filter(([key, value]) => key.startsWith(category + '|') && value > 0.005);
    return entries.map(([key, value]) => [key.split('|')[1], value]);
  }
  /**
   * The other party, as a link (or the outside world).
   *
   * @param {string} id - the other party's id
   * @returns {string} the HTML
   */
  function who(id) {
    if (id === 'world') {
      return '🌍 outside';
    }
    return link(id);
  }
  const rows = [];
  /**
   * Adds a row for each payer of one kind of income.
   *
   * @param {string} label - the row's label
   * @param {string} category - the flow's category
   * @param {string} icon - its icon
   * @returns {void}
   */
  function addIncome(label, category, icon) {
    for (const [id, value] of byParty(moneyIn, category)) {
      rows.push({ label, detail: `${icon} ${who(id)}`, amount: `<span style="color:var(--good)">+${money(value)}</span>` });
    }
  }
  /**
   * Adds a row for each payee of one kind of spending, with the units bought where there were any.
   *
   * @param {string} label - the row's label
   * @param {string} category - the flow's category (a good, or e.g. 'repairs')
   * @param {string} icon - its icon
   * @returns {void}
   */
  function addSpending(label, category, icon) {
    for (const [id, value] of byParty(moneyOut, category)) {
      let bought = units[category + '|' + id];
      if (bought == null && category === 'shelter') {
        const home = town.byId[household.home];
        if (home) {
          bought = units[category + '|' + home.id];
        }
      }
      let unitsText = '';
      if (bought != null && GOODS[category]) {
        unitsText = ` ${unitsOf(bought, category)}`;
      }
      rows.push({ label, detail: `${icon}${unitsText} ${who(id)}`, amount: `−${money(value)}` });
    }
  }
  addIncome('wage', 'wages', '👷');
  addIncome('profits', 'dividends', '💼');
  const tenants = byParty(moneyIn, 'shelter');
  if (tenants.length) {
    let rentIn = 0;
    for (const [, value] of tenants) {
      rentIn += value;
    }
    let tenantWord = 'tenant';
    if (tenants.length > 1) {
      tenantWord = 'tenants';
    }
    rows.push({ label: 'rent in', detail: `🏠 ${tenants.length} ${tenantWord}`, amount: `<span style="color:var(--good)">+${money(rentIn)}</span>` });
  }
  addSpending('rent', 'shelter', goodIcon('shelter'));
  for (const good of SHOP_GOODS) {
    addSpending('shopping', good, goodIcon(good));
  }
  for (const utility of UTILITIES) {
    addSpending('bills', utility, goodIcon(utility));
  }
  addSpending('upkeep', 'upkeep', '🔧');
  addSpending('repairs', 'repairs', '🛠️');
  addSpending('built', 'construction', '🏗️');
  addSpending('invested', 'investment', '💼');
  addSpending('debts', 'debts paid', '🧾');
  const toBank = flowSum(moneyOut, category => category === 'savings');
  const fromBank = flowSum(moneyIn, category => category === 'savings withdrawn');
  if (toBank > 0.005) {
    rows.push({ label: 'saved', detail: '🏦 to the bank', amount: `−${money(toBank)}` });
  }
  if (fromBank > 0.005) {
    rows.push({ label: 'savings', detail: '🏦 from the bank', amount: `<span style="color:var(--good)">+${money(fromBank)}</span>` });
  }
  const net = sum(moneyIn) - sum(moneyOut);
  let previousLabel = '';
  const html = rows.map(function (row) {
    let label = row.label;
    if (label === previousLabel) {
      label = '';
    }
    previousLabel = row.label;
    return `<tr><td>${label}</td><td>${row.detail}</td><td class="num">${row.amount}</td></tr>`;
  });
  return `<h3>Yesterday <small class="muted">the last full day</small></h3><table class="ledger">${html.join('')}<tr class="net"><td>net</td><td></td><td class="num">${signedMoney(net)}</td></tr></table>`;
}

/**
 * A rate of a need in words: per day, or per week when under one a day (or for a weekly need).
 *
 * @param {number} perDay - the rate a day
 * @returns {string} e.g. '1.3 a day', '0.5 a week'
 */
function rateText(perDay) {
  if (perDay < 1 - 1e-9) {
    return `${shortNumber(perDay * 7)} a week`;
  }
  return `${shortNumber(perDay)} a day`;
}

/**
 * An amount of a need: for a want drawn for today (it has a rate), the whole units wanted today; otherwise per day or,
 * under one a day (or for a weekly need), per week.
 *
 * @param {object} want - the want, with per ('day' or 'week') and, if drawn for today, its rate a day
 * @param {number} value - the amount: today's units for a drawn want, otherwise per want.per
 * @returns {string} the text
 */
function wantAmount(want, value) {
  if (want.rate != null) {
    return `${shortNumber(value)} today`;
  }
  if (want.per === 'week') {
    return `${shortNumber(value)} a week`;
  }
  if (value < 1) {
    return `${shortNumber(value * 7)} a week`;
  }
  return `${shortNumber(value)} a day`;
}

/**
 * Whether a row of wants was met (✓), partly met (½ and how much) or not (✗), as a table cell's class and text.
 *
 * @param {object} want - a scored row (n, amount, per)
 * @returns {Array<string>} [class, text]
 */
function wantMark(want) {
  if (want.n >= want.amount * 0.95) {
    return ['ok', '✓'];
  }
  if (want.n > 1e-3) {
    return ['', `½ ${wantAmount(want, want.n)}`];
  }
  return ['no', '✗'];
}

/**
 * One table row for a want of one person: its name (hover: how its amount is worked out), amount, ✓/✗ and why not,
 * with its quality, since when and how strong it is.
 *
 * @param {object} want - a scored row from today's shopping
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
    notes.push(`since day ${want.unlocked}`);
  }
  if (need.unlock && want.strength < 0.999) {
    notes.push(`${percentText(want.strength)} strength (grows as they try it)`);
  }
  let markClass = 'muted';
  let mark = '–';
  if (want.amount > 1e-6) {
    [markClass, mark] = wantMark(want);
  } else {
    notes.push('not today');
  }
  let rate = '';
  if (want.rate != null && Math.abs(want.rate - want.amount) > 1e-6) {
    rate = ` <small class="muted" title="Wanted on average; today's amount is drawn from it in whole units">(${rateText(want.rate)})</small>`;
  }
  return `<tr><td title="${countsInWords(need)} · ${amountInWords(need)}">${need.icon || ''} ${want.label}</td><td>${wantAmount(want, want.amount)}${rate}</td><td class="${markClass}">${mark}</td><td class="muted">${notes.join(' · ')}</td></tr>`;
}

/**
 * The table rows for the home's needs (shelter, power, water: one amount for everyone living there): amount, ✓/✗ and
 * a note (the home's quality, or the price paid).
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function homeNeedRows(household) {
  const town = app.town;
  const needs = household.needs || {};
  return (household.needsToday || []).filter(entry => entry.buying !== 'shop').map(function (entry) {
    const need = NEED_BY_KEY[entry.key];
    const met = needs[entry.key] || { units: 0, price: 0 };
    let note = '';
    if (need.buying === 'home') {
      note = `a ${qualityName(unitOf(town, household).quality)} home`;
      if (entry.n < 0.999) {
        note = 'no night’s shelter';
      }
    } else if (entry.n >= entry.amount * 0.95) {
      note = `${priceText(met.price)} each`;
    } else {
      note = shortWhy(household, entry);
    }
    const [markClass, mark] = wantMark(entry);
    return `<tr><td title="${amountInWords(need)}">${need.icon || ''} ${entry.label}</td><td>${wantAmount(entry, entry.amount)}</td><td class="${markClass}">${mark}</td><td class="muted">${note}</td></tr>`;
  }).join('');
}

/**
 * What the household's people want, person by person (needs.jsonc): for each, their own wants with amount, ✓/✗ and
 * why not; then the home's needs, shared by everyone living there; then the wants not yet possible, and what they wait
 * for. Hovering a need's name says how its amount is worked out.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML, or '' before its first shopping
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
    const contentmentText = `contentment ${percentText(person.contentmentToday ?? 1)}`;
    rows += `<tr><td colspan="4"><b>${person.name}</b> <small class="muted">${contentmentText}</small></td></tr>`;
    rows += own.map(wantRow).join('');
  }
  rows += `<tr><td colspan="4"><b>Home</b> <small class="muted">shared by everyone living there</small></td></tr>`;
  rows += homeNeedRows(household);

  // wants not yet possible (each person's unlock waits on the same things, so each is listed once)
  const laterKeys = [];
  for (const want of shopping.wants) {
    if (!want.on && NEED_BY_KEY[want.key].unlock && !laterKeys.includes(want.key)) {
      laterKeys.push(want.key);
    }
  }
  const later = laterKeys.map(function (key) {
    const need = NEED_BY_KEY[key];
    const unlock = need.unlock;
    const days = unlock.afterDays - (town.day - household.since);
    const waits = [];
    if (days > 0) {
      waits.push(`after ${days} more days here`);
    }
    if ((household.incomeEMA || 0) < unlock.minIncome) {
      waits.push(`once earning ${money(unlock.minIncome)} a day`);
    }
    const waitText = waits.join(', ') || 'once the needs below are reliably met';
    return `${need.label} (${waitText})`;
  });
  let laterText = '';
  if (later.length) {
    laterText = `<p class="facts">Not yet: ${later.join(' · ')}</p>`;
  }
  return `<h3>Wants <small class="muted">yesterday, the last full day · contentment ${percentText(household.contentmentToday ?? 1)}</small></h3><table class="ledger wants">${rows}</table>${laterText}`;
}

/**
 * The units a household bought today towards a must-meet need, all its people together.
 *
 * @param {object} shopping - the household's shopping today
 * @param {string} needKey - the need
 * @returns {number|null} the units, or null if nobody had that need today
 */
function mustMeetGotFor(shopping, needKey) {
  const gotByRow = shopping.mustMeetGot || {};
  let total = null;
  for (const want of shopping.wants || []) {
    if (want.key === needKey && gotByRow[want.rowKey] != null) {
      total = (total || 0) + gotByRow[want.rowKey];
    }
  }
  return total;
}

/**
 * An ordinal number in words' style: 1st, 2nd, 3rd, 4th, 11th, 21st...
 *
 * @param {number} number - a whole number, 1 or more
 * @returns {string} e.g. '3rd'
 */
function ordinal(number) {
  const lastTwo = number % 100;
  if (lastTwo >= 11 && lastTwo <= 13) {
    return number + 'th';
  }
  const last = number % 10;
  if (last === 1) {
    return number + 'st';
  }
  if (last === 2) {
    return number + 'nd';
  }
  if (last === 3) {
    return number + 'rd';
  }
  return number + 'th';
}

/**
 * A text with its first letter made a capital: "cooking" → "Cooking".
 *
 * @param {string} text - the text
 * @returns {string} the text, capitalised
 */
function capitalised(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * A household's groceries at home (its pantry), as a small table: the total against the pantry's cap, then one row
 * for each quality, and what's set aside for tonight's cooking.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function pantryTable(household) {
  const town = app.town;
  const held = [];
  for (const good of goodsHeld(household.pantry)) {
    for (const part of listByQuality(household.pantry, good)) {
      held.push({ good, quality: part.quality, units: part.units });
    }
  }
  const firstGood = STOCKPILED_GOODS[0];
  const usedFor = stockpileRuleOf(firstGood).usedFor;
  const label = STOCKPILED_GOODS.map(good => `${goodBadge(good, null)} ${GOODS[good].label}`).join(', ') + ' at home';
  const title = `The pantry: ${usedFor} uses it up each night, and the shopper tops it up when it runs low`;
  const rows = storeRows(label, title, held, pantryCap(town, household), {});
  let setAside = '';
  const basket = household.basket;
  if (basket && basket.day === town.day && basket.setAside) {
    const units = inventoryTotal(basket.setAside);
    if (units > 0) {
      setAside = ` · ${shortNumber(units)} set aside for tonight’s ${usedFor}`;
    }
  }
  let keeps = '';
  for (const good of STOCKPILED_GOODS) {
    const preferences = membersOf(town, household).filter(person => person.stockpiles && person.stockpiles[good]).map(function (person) {
      return `${person.name} ${daysText(person.stockpiles[good].days)}`;
    });
    if (preferences.length) {
      keeps += ` (they like to keep: ${preferences.join(', ')} of ${stockpileRuleOf(good).phrase}; the shopper’s own choice counts)`;
    }
  }
  const note = `<p class="facts">${capitalised(usedFor)} uses them up each night, and when it runs low the shopper tops it up to the days of ${stockpileRuleOf(firstGood).phrase} they like to keep${keeps}${setAside}</p>`;
  return `<table class="ledger kept">${rows}</table>${note}`;
}

/**
 * Who went without part of a must-meet need today, one sentence each: "Cleo went without a 3rd portion: money ran
 * short."
 *
 * @param {Household} household - the household
 * @returns {string} the sentences, or '' if nobody went without
 */
function wentWithoutText(household) {
  const town = app.town;
  const shopping = household.shopping || {};
  const sentences = (shopping.wentWithout || []).map(function (entry) {
    const person = town.byId[entry.person];
    const unit = needUnit(NEED_BY_KEY[entry.need]);
    const whole = Math.floor(entry.got + 0.05);
    const wanted = Math.ceil(entry.amount - 0.05);
    const first = whole + 1;
    let what;
    if (entry.got - whole > 0.05) {
      what = `had only ${shortNumber(entry.got)} of ${shortNumber(entry.amount)} ${plural(unit)}`;
    } else if (whole === 0 && wanted > 1) {
      what = `went without all ${wanted} ${plural(unit)}`;
    } else if (first >= wanted) {
      what = `went without a ${ordinal(first)} ${unit}`;
    } else if (first + 1 === wanted) {
      what = `went without a ${ordinal(first)} and ${ordinal(wanted)} ${unit}`;
    } else {
      what = `went without the ${ordinal(first)} to ${ordinal(wanted)} ${plural(unit)}`;
    }
    return `${person.name} ${what}: ${entry.why}.`;
  });
  return sentences.join(' ');
}

/**
 * A short line of one person's own wants today: "Hunger 3 ✓ · Meals out 1 ✓ · Coffee 1.4 a day ½ 1 a day".
 *
 * @param {Household} household - the household
 * @param {Person} person - one of its people
 * @returns {string} the text, or '' before the household's first shopping
 */
function personWantsLine(household, person) {
  const shopping = household.shopping;
  if (!shopping || !shopping.wants) {
    return '';
  }
  const own = shopping.wants.filter(want => want.person === person.id && want.on && want.amount > 1e-6);
  return own.map(function (want) {
    const mark = wantMark(want)[1];
    return `${want.label} ${wantAmount(want, want.amount)} ${mark}`;
  }).join(' · ');
}

/**
 * Why a basic need is short today, in a few words.
 *
 * @param {Household} household - the household
 * @param {object} entry - the need's score today (key, amount)
 * @returns {string} the reason
 */
function shortWhy(household, entry) {
  const town = app.town;
  const need = NEED_BY_KEY[entry.key];
  const shopping = household.shopping || {};
  if (need.buying === 'home') {
    return `a ${qualityName(unitOf(town, household).quality)} home`;
  }
  if (need.buying === 'utility') {
    const available = town.avail[need.goods[0]];
    if (available < 0.999) {
      return `only ${percentText(available)} supplied today`;
    }
    return `can't afford it`;
  }
  const got = mustMeetGotFor(shopping, entry.key);
  if (got != null && got < entry.amount - 0.05) {
    return `can only afford ${shortNumber(got)} of ${shortNumber(entry.amount)}`;
  }
  const bought = (shopping.bought || []).filter(purchase => need.goods.includes(purchase.good));
  bought.sort((a, b) => b.units - a.units);
  let mostly = 'cheap';
  if (bought[0] && qualityName(bought[0].quality)) {
    mostly = qualityName(bought[0].quality);
  }
  const goodsText = need.goods.map(good => GOODS[good].label.toLowerCase()).join(' and ');
  return `mostly ${mostly} ${goodsText}`;
}

/**
 * A household's status sentence: an owner, looking for work with nobody in it working (and how soon it might leave),
 * doing well, or short of its worst basic need.
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores today
 * @returns {Array<string>} [tone, text]
 */
function householdStatus(household, basics) {
  const town = app.town;
  const working = hasWork(town, household);
  const ownsBusiness = town.nodes.some(function (node) {
    if (node.gone) {
      return false;
    }
    const ownsFirm = node.kind === 'firm' && node.open && node.owner === household.id;
    const letsHomes = node.kind === 'residence' && node.tenure === 'rent' && node.landlord === household.id;
    return ownsFirm || letsHomes;
  });
  if (!working && ownsBusiness) {
    return ['good', 'An owner: lives off profits and rent, and won’t leave town for want of a job.'];
  }
  if (!working) {
    const openJobs = vacancies(town);
    let look = 'Looking for work: no open jobs.';
    if (openJobs.length) {
      look = `Looking for work: ${link(openJobs[0].id)} is hiring at ${priceText(openJobs[0].wage)}.`;
    }
    const grace = SETTINGS.migration.leaving.graceDays - household.unempDays;
    const days = Math.round(wealth(household) / livingCost(household));
    let leaving = `A ${percentPrecise(leaveChance(household))} chance a day of leaving town`;
    if (grace > 0) {
      leaving = `Starts thinking of leaving town in ${grace} days`;
    }
    return ['bad', `${look} ${leaving} (savings cover ${days} days).`];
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
    return [tone, `Short on ${NEED_BY_KEY[lowest.key].label.toLowerCase()}: ${shortWhy(household, lowest)}.`];
  }
  return ['good', ''];
}

/**
 * The bars for a household's basic needs: its home, what it eats, and its bills (one bar while all are met).
 *
 * @param {Household} household - the household
 * @param {Array<object>} basics - its basic needs' scores today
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
      let note = `${where}, ${qualityName(unit.quality)}, ${priceText(unitRent(home, unit))}`;
      if (home.gone) {
        note = `sleeping rough where ${home.name} stood: takes a home when one is free, leaves when the money runs out`;
      } else if (home.tenure === 'own') {
        note = `own house, ${qualityName(unit.quality)}`;
      }
      html += needBar(goodIconWithMark(need.goods[0] || 'shelter', unit.quality), need.label, basicLevel(entry), note);
    } else if (need.buying === 'shop') {
      const merged = {};
      for (const purchase of shopping.bought || []) {
        if (!need.goods.includes(purchase.good)) {
          continue;
        }
        const key = purchase.id + '|' + purchase.good + '|' + purchase.quality;
        if (merged[key]) {
          merged[key] = Object.assign({}, merged[key], { units: merged[key].units + purchase.units });
        } else {
          merged[key] = Object.assign({}, purchase);
        }
      }
      const parts = Object.values(merged).filter(purchase => purchase.units > 0.05).map(function (purchase) {
        let where = link(purchase.id);
        if (purchase.id === 'world') {
          where = '🌍 outside';
        }
        return `${shortNumber(purchase.units)} ${goodIconWithMark(purchase.good, purchase.quality)} ${where}`;
      });
      const got = mustMeetGotFor(shopping, entry.key);
      const short = got != null && got < entry.amount - 0.05;
      let amountText = `${shortNumber(entry.amount)} a day`;
      if (short) {
        amountText = `had ${shortNumber(got)} of ${shortNumber(entry.amount)}`;
      }
      const budget = (shopping.budget || {}).total || 0;
      html += needBar(need.icon || '', need.label, basicLevel(entry), `${parts.join(' + ') || 'nothing'} · ${priceText(budget)} budget · ${amountText}`);
    }
  }
  const utilityKeys = basics.filter(entry => NEED_BY_KEY[entry.key].buying === 'utility').map(entry => entry.key);
  const allMet = utilityKeys.every(key => needs[key].level > 0.999);
  if (utilityKeys.length && allMet) {
    const icons = utilityKeys.map(key => NEED_BY_KEY[key].icon || '').join('');
    let bills = 0;
    for (const key of utilityKeys) {
      bills += needs[key].units * needs[key].price;
    }
    html += needBar(`<span style="font-size:.62em;letter-spacing:-1px">${icons}</span>`, 'Bills', 1, `${priceText(bills)} a day`);
  } else {
    for (const key of utilityKeys) {
      const good = NEED_BY_KEY[key].goods[0];
      let note = `can't afford it`;
      if (needs[key].level > 0.999) {
        note = priceText(needs[key].price);
      } else if (town.avail[good] < 0.999) {
        note = `only ${percentText(town.avail[good])} supplied today`;
      }
      html += needBar(NEED_BY_KEY[key].icon || goodIcon(good), NEED_BY_KEY[key].label, needs[key].level, note);
    }
  }
  return html;
}

/**
 * A household's people, one row each: their face for their wellbeing, their name, then their job and wage, or
 * "looking for work", and what they're doing right now; then, for each, their wellbeing, how their trips have felt
 * (travel satisfaction, and their last trip), how much food they like to keep at home, what they're still to go out
 * for today, and their own wants today.
 *
 * @param {Household} household - the household
 * @returns {string} the HTML
 */
function membersBlock(household) {
  const town = app.town;
  const members = membersOf(town, household);
  const rows = members.map(function (person) {
    let work = 'looking for work';
    if (person.job) {
      const line = town.byId[person.job];
      work = `${roleName(line)} at ${link(line.business.id)} · ${money(line.wage)}/day`;
    }
    const now = activityText(town, personPosition(town, person, town.clock));
    return `<li><span class="face" title="wellbeing ${percentText(person.wb)}">${face(person.wb)}</span><span class="nm">${person.name}</span><span class="muted">${work} · now ${now}</span></li>`;
  }).join('');
  const lines = members.map(function (person) {
    const wants = personWantsLine(household, person);
    let wantsText = '';
    if (wants) {
      wantsText = ` · wants ${wants}`;
    }
    return `<b>${person.name}</b>: ${percentText(person.wb)} wellbeing (also how fast they work) · ${travelText(person)} · ${stockpileText(person)}${errandsText(person)}${wantsText}`;
  });
  return `<h3>People</h3><ul class="wk">${rows}</ul>${facts(lines)}`;
}

/**
 * How much of each stockpiled good a person likes to keep at home (their stockpiling preference, step 2c-4a), and when
 * it last rose: "likes to keep 2.5 days of food at home (last up on day 12, after a sell-out or going short)". When
 * they do the run, it sets how far they top the stock up.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function stockpileText(person) {
  const parts = [];
  for (const good in person.stockpiles || {}) {
    const preference = person.stockpiles[good];
    let why = '';
    if (preference.raisedDay !== null && preference.raisedDay !== undefined) {
      why = ` (last up on day ${preference.raisedDay}, after a sell-out or going short; easing back on calm days)`;
    }
    parts.push(`likes to keep <b>${daysText(preference.days)}</b> of ${stockpileRuleOf(good).phrase} at home${why}`);
  }
  return parts.join(' · ');
}

/**
 * How a person's trips have felt: their travel satisfaction (it makes up part of their contentment), and their last
 * trip's walk and wait.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function travelText(person) {
  const travel = person.travel ?? 1;
  let tone = '';
  if (travel < BEHAVIOUR.travel.switchBelow) {
    tone = ' class="bad"';
  }
  let last = '';
  const trip = person.lastTrip;
  if (trip) {
    const waited = trip.waited + trip.queued;
    let waitText = '';
    if (waited >= 1) {
      waitText = `, waited ${shortNumber(waited)} min`;
    }
    last = ` (last trip: ${shortNumber(trip.walked)} min walk to ${nameOf(trip.place)}${waitText})`;
  }
  return `trips <b${tone}>${percentText(travel)}</b> satisfying${last}`;
}

/**
 * What a person is still to go out for today, from their errands: "still to go: lunch at the Diner, groceries at the
 * Grocery (paid)". Empty if nothing.
 *
 * @param {Person} person - the person
 * @returns {string} the HTML
 */
function errandsText(person) {
  const town = app.town;
  const errands = plansOf(town, person).errands;
  if (!errands.length) {
    return '';
  }
  const words = { meals: 'a meal', coffee: 'coffee', groceries: 'groceries' };
  const parts = errands.map(function (errand) {
    let text = `${words[errand.good] || errand.good} at ${nameOf(errand.place)}`;
    if (errand.status === 'bought') {
      text += ' (paid)';
    }
    return text;
  });
  return ` · still to go out for: ${parts.join(', ')}`;
}

/**
 * A household's view: who it is (a single or a couple) and where it lives, then its tabs. Overview: its wellbeing and
 * contentment (its people's means), wages and savings, its status, who went without what today, its basic needs and
 * its recent decisions. People: its people, their jobs, wellbeing and own wants. Needs & wants: each person's wants,
 * then the home's needs. Money: where its money goes and today's ledger.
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
  let work = `nobody working for ${household.unempDays} days`;
  if (workers.length === members.length) {
    work = 'all working';
  } else if (workers.length) {
    work = `${workers.length} of ${members.length} working`;
  }
  let living;
  if (home.tenure === 'own') {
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
  const contentmentShare = SETTINGS.wellbeing.contentmentShare;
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
  const split = `${percentText(1 - contentmentShare)} basic needs + ${percentText(contentmentShare)} contentment, the mean of its people’s`;
  const splitShort = `(${percentText(1 - contentmentShare)} basics + ${percentText(contentmentShare)} contentment)`;
  let wageTile = ['—', 'out of work'];
  if (workers.length === 1) {
    wageTile = [money(householdWages(town, household)), 'wage a day'];
  } else if (workers.length > 1) {
    wageTile = [money(householdWages(town, household)), 'wages a day'];
  }
  let savingsLabel = 'savings';
  if (household.bank > 1) {
    savingsLabel = `${money(household.bank)} in bank`;
  }
  const keyNumbers = tiles([
    [percentText(household.wb), `wellbeing <small title="${split}">${splitShort}</small>`, wellbeingTone],
    [percentText(contentment), 'contentment', contentmentTone],
    wageTile,
    [money(household.cash + (household.bank || 0)), savingsLabel],
  ]);
  const [tone, text] = householdStatus(household, basics);
  return tabbedCard('household', header, [
    {
      key: 'overview',
      label: 'Overview',
      render: function () {
        const decisions = decisionList(household, 6) || '<p class="facts">None yet.</p>';
        const wentWithout = facts([wentWithoutText(household)]);
        return keyNumbers + statusLine(tone, text) + wentWithout + pantryTable(household) + basicNeedBars(household, basics) + `<h3>Recent decisions</h3>` + decisions;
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
        return wantsBlock(household) || '<p class="facts">Nothing yet: it hasn’t been shopping.</p>';
      },
    },
    {
      key: 'money',
      label: 'Money',
      render: function () {
        return moneyBar(household) + householdLedger(household);
      },
    },
  ]);
}

// ----- Homes -----------------------------------------------------------------------------------------------------------
// A home building is built to a quality (its cap). Each unit (flat) keeps its own condition: paid upkeep keeps a unit
// there, unpaid upkeep lets it slip below, unit by unit.

/**
 * How many days until a unit drops a quality, at today's share of its upkeep paid.
 *
 * @param {HomeUnit} unit - the unit
 * @returns {number|null} the days, or null if it isn't falling (or is already Poor)
 */
function daysToDrop(unit) {
  const thresholds = HOMES.qualityDrops.filter(threshold => unit.condition >= threshold - 1e-12);
  thresholds.sort((a, b) => b - a);
  const nextDropAt = thresholds[0];
  const rate = SETTINGS.homes.decayPerDay * (1 - (unit.upkeepShare ?? 1));
  if (nextDropAt == null || rate <= 0 || unit.quality === 'poor') {
    return null;
  }
  return Math.max(0, Math.round((unit.condition - nextDropAt) / rate));
}

/**
 * The unit of a building that will drop a quality soonest at today's upkeep, and when.
 *
 * @param {Home} home - the home building
 * @returns {{unit: HomeUnit, days: number}|null} the unit and the days, or null if none is falling
 */
function nextUnitToDrop(home) {
  let soonest = null;
  for (const unit of home.units) {
    const days = daysToDrop(unit);
    if (days != null && (!soonest || days < soonest.days)) {
      soonest = { unit, days };
    }
  }
  return soonest;
}

/**
 * The words for a number of a building's units: "flat" or "flats".
 *
 * @param {number} count - how many
 * @returns {string} e.g. '1 flat', '3 flats'
 */
function flatsText(count) {
  if (count === 1) {
    return '1 flat';
  }
  return `${count} flats`;
}

/**
 * A home building's status sentence: kept up, or falling (all of it, or the units whose upkeep went unpaid, and when
 * the next one drops a quality), and any repair it's waiting on.
 *
 * @param {Home} home - the home building
 * @returns {Array<string>} [tone, text]
 */
function homeStatus(home) {
  const below = home.units.filter(unit => unit.quality !== home.built);
  const unpaid = home.units.filter(unit => (unit.upkeepShare ?? 1) < 0.999);
  const single = home.units.length === 1;
  let text;
  let tone;
  if (!unpaid.length) {
    if (below.length && single) {
      text = `Kept up, but still ${qualityName(below[0].quality)} until it’s repaired.`;
      tone = 'warn';
    } else if (below.length) {
      text = `Kept up, but ${flatsText(below.length)} still below ${qualityName(home.built)} until repaired.`;
      tone = 'warn';
    } else {
      text = `Kept up: stays ${qualityName(home.quality)}.`;
      tone = 'good';
    }
  } else {
    const share = unpaid[0].upkeepShare ?? 0;
    let paid = 'Upkeep not paid';
    if (unpaid.length < home.units.length) {
      paid = `Upkeep paid on ${home.units.length - unpaid.length} of ${home.units.length} flats; the other ${flatsText(unpaid.length)} decaying`;
    } else if (share > 0) {
      paid = `Only ${percentText(share)} of upkeep paid`;
    }
    let dropText = '';
    const next = nextUnitToDrop(home);
    if (next) {
      const lower = qualityName(QUALITY_KEYS[qualityIndex(next.unit.quality) - 1]);
      if (single) {
        dropText = `, drops to ${lower} in ~${next.days} days`;
      } else {
        dropText = `, ${unitName(home, next.unit)} drops to ${lower} in ~${next.days} days`;
      }
    }
    if (unpaid.length < home.units.length) {
      text = `${paid}${dropText}.`;
    } else {
      text = `${paid}: condition falling${dropText}.`;
    }
    tone = 'bad';
  }
  if (below.length && home.renoWhy) {
    text += ` ${home.renoWhy}.`;
  }
  return [tone, text];
}

/**
 * How many bedrooms, in words.
 *
 * @param {number} count - how many bedrooms
 * @returns {string} e.g. '1 bedroom', '3 bedrooms'
 */
function bedroomsText(count) {
  if (count === 1) {
    return '1 bedroom';
  }
  return `${count} bedrooms`;
}

/**
 * What one unit uses a day of the needs that go by the home (power and water), at its quality now.
 *
 * @param {Home} home - a home building
 * @param {HomeUnit} unit - one of its units
 * @returns {string} e.g. '⚡ 10 · 💧 10'
 */
function homeUseText(home, unit) {
  const amounts = homeAmounts(home, unit);
  return Object.keys(amounts).map(key => `${NEED_BY_KEY[key].icon || ''} ${shortNumber(amounts[key])}`).join(' · ');
}

/**
 * A range of numbers in words: one number when they're all the same (as written), else lowest–highest.
 *
 * @param {Array<number>} values - the numbers
 * @param {function(number): string} format - writes one, e.g. percentText
 * @returns {string} e.g. '95%' or '38–95%'
 */
function rangeText(values, format) {
  const lowest = format(Math.min(...values));
  const highest = format(Math.max(...values));
  if (lowest === highest) {
    return lowest;
  }
  return `${lowest}–${highest}`;
}

/**
 * A building's units grouped by what they are now: one group per kind of unit at each quality, in unit order.
 *
 * @param {Home} home - a home building
 * @returns {Array<Array<HomeUnit>>} the groups
 */
function unitGroups(home) {
  const groups = new Map();
  for (const unit of home.units) {
    const key = unit.kind + '|' + unit.quality;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(unit);
  }
  return [...groups.values()];
}

/**
 * A home's cost card: one night of shelter, each kind of unit's upkeep (a cash cost a day), its cost against its
 * rent, and what each kind of unit uses at its quality now.
 *
 * @param {Home} home - a rented home building
 * @returns {string} the HTML
 */
function homeCostCard(home) {
  const product = productOf(home);
  const cost = home.cost || { parts: {}, total: 0 };
  const upkeepRows = HOME_TYPES[home.homeType].units.map(function (unitKind) {
    let count = '';
    if (unitKind.count > 1) {
      count = ` (${unitKind.count} of them)`;
    }
    return `<tr><td>🔧 upkeep</td><td>a ${qualityName(home.built)} flat of ${bedroomsText(unitKind.bedrooms)}${count}, a day</td><td class="num">${priceText(unitKind.upkeep[home.built])}</td></tr>`;
  });
  let foot = `Cost ${priceText(cost.total)} · rent ${priceText(home.price)} (${percentText(home.price / cost.total - 1)} over cost)`;
  if (home.target && Math.abs(home.price / home.target - 1) > 0.01) {
    foot += ` · target ${priceText(home.target)}`;
  }
  const today = `Today: ${shortNumber(home.servedT || 0)} of ${home.cap} nights sold`;
  const bills = unitGroups(home).map(function (group) {
    const unit = group[0];
    let who = 'Each flat';
    if (group.length < home.units.length) {
      who = group.length === 1 ? unitName(home, unit) : `${flatsText(group.length)} (${group.map(member => member.index + 1).join(', ')})`;
    }
    return `${who}: ${homeUseText(home, unit)} units a day (${bedroomsText(unit.bedrooms)}, at ${qualityName(unit.quality)}), rent ${priceText(unitRent(home, unit))} a night`;
  });
  const billRows = bills.map(line => `<tr class="ft"><td colspan="3">${line}</td></tr>`).join('');
  return `<table class="card"><tr><td colspan="3" class="ct">${oneUnit(product, home.quality)} ${goodIconWithMark(product, home.quality)}</td></tr>${upkeepRows.join('')}
    <tr class="ft"><td colspan="3">${foot}</td></tr><tr class="ft"><td colspan="3">${today}</td></tr>
    ${billRows}<tr class="ft"><td colspan="3">Tenants pay their flat’s bills; a flat below the building’s best quality rents for less</td></tr></table>`;
}

/**
 * A home's view: an owner-occupied house (its condition and upkeep, with no tabs: there's little to show), or a rented
 * building, with tabs. Overview: rent, occupancy, condition, the landlord's take, its status and decisions. Residents:
 * its units (flats), each with its bedrooms, condition, quality now and who lives there. Costs: its cost card and what
 * the landlord makes a day.
 *
 * @param {Home} home - the home building
 * @returns {string} the HTML
 */
function renderHome(home) {
  const town = app.town;
  const occupants = households(town).filter(household => household.home === home.id);
  let demolishButton = '';
  if (!home.gone) {
    demolishButton = `<p class="debug"><button data-dbg="demolish" data-id="${home.id}">Debug: demolish (residents rehouse at once)</button></p>`;
  }
  const below = home.units.filter(unit => qualityIndex(unit.quality) < qualityIndex(home.built));
  let belowText = '';
  if (below.length) {
    belowText = ` <small class="bad-text">▾ ${flatsText(below.length)} below</small>`;
  }
  let header = `<h2><span class="em">${home.emoji}</span>${home.name} ${qualityChip(home.quality)}${belowText}</h2>`;
  let conditionTone = '';
  if (home.units.some(unit => unit.quality !== home.built)) {
    conditionTone = 'bad';
  }
  const conditions = home.units.map(unit => unit.condition);
  const conditionTile = [rangeText(conditions, percentText), `condition · built ${qualityName(home.built)}`, conditionTone];
  if (home.tenure === 'own') {
    const resident = occupants[0];
    let who = 'Empty';
    if (resident) {
      who = `${link(resident.id)} lives here and owns it`;
    }
    const [tone, text] = homeStatus(home);
    const keyNumbers = tiles([
      conditionTile,
      [String(home.units[0].bedrooms), 'bedrooms'],
      [priceText(buildingUpkeep(home)), 'upkeep a day'],
      [homeUseText(home, home.units[0]), 'units a day'],
    ]);
    return header + `<p class="sub">${who}</p>` + keyNumbers + statusLine(tone, text) + decisionList(home) + demolishButton;
  }
  let landlord = 'nobody';
  if (home.landlord === 'world') {
    landlord = '🌍 an outside investor';
  } else if (home.landlord) {
    landlord = link(home.landlord);
  }
  const kinds = HOME_TYPES[home.homeType].units.map(unitKind => `${unitKind.count} of ${bedroomsText(unitKind.bedrooms)}`);
  header += `<p class="sub">${flatsText(home.cap)}: ${kinds.join(' and ')} · landlord ${landlord}</p>`;
  const rents = home.units.map(unit => unitRent(home, unit));
  const keyNumbers = tiles([
    [rangeText(rents, priceText), 'rent a night'],
    [`${occupants.length}/${home.cap}`, 'occupied'],
    conditionTile,
    [signedMoney(home.profitEMA || 0), 'a day to landlord'],
  ]);
  let occupancyText = 'Empty.';
  if (occupants.length >= home.cap) {
    occupancyText = 'Full.';
    if (isSoldOut(home)) {
      occupancyText = 'Full, with people wanting in, so raising rent.';
    }
  } else if (occupants.length) {
    occupancyText = `${flatsText(home.cap - occupants.length)} empty.`;
  }
  const [tone, text] = homeStatus(home);
  let landlordName = nameOf(home.landlord);
  let outsideLandlordLine = '';
  if (home.landlord === 'world') {
    landlordName = '🌍 outside';
    outsideLandlordLine = outsideLandlordStatus(home);
  }
  return tabbedCard('home', header, [
    {
      key: 'overview',
      label: 'Overview',
      render: function () {
        return keyNumbers + outsideLandlordLine + statusLine(tone, `${occupancyText} ${text}`) + decisionList(home);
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
        const perDay = `<p class="money">Per day: rent ${money(home.revEMA || 0)} − upkeep ${money(home.upkeepT || 0)} = ${signedMoney(home.profitEMA || 0)} to ${landlordName}</p>`;
        return homeCostCard(home) + perDay;
      },
    },
  ]);
}

/**
 * How the outside world's market looks, in a word, by its average price index: weak (below 0.97), strong (above 1.03)
 * or steady.
 *
 * @param {number} index - the average outside price index (1 is normal)
 * @returns {string} 'weak', 'strong' or 'steady'
 */
function outsideMarketWord(index) {
  if (index < 0.97) {
    return 'weak';
  }
  if (index > 1.03) {
    return 'strong';
  }
  return 'steady';
}

/**
 * An outside-owned building's landlord this month, in plain words: keeping it up, or letting it go, with this month's
 * chance and how the outside market looks. "Landlord from out of town: letting it go this month (the outside market is
 * weak: a 23% chance a month)".
 *
 * @param {Home} home - a building whose landlord is the outside world
 * @returns {string} the HTML (a status line)
 */
function outsideLandlordStatus(home) {
  const town = app.town;
  const market = outsideMarketWord(outsideMarketIndex(town));
  const chance = percentText(outsideNeglectChance(town));
  if (home.neglected) {
    return statusLine('bad', `Landlord from out of town: letting it go this month, paying no upkeep (the outside market is ${market}: a ${chance} chance a month).`);
  }
  return statusLine('good', `Landlord from out of town: keeping it up this month (a ${chance} chance a month it lets it go; the outside market is ${market}).`);
}

/**
 * A rented building's units (flats): one row per unit, in order, with its bedrooms, condition and quality now, its
 * rent a night, and who lives there (linked to their card, with how many people and their wellbeing) or that it's
 * empty.
 *
 * @param {Home} home - a rented home building
 * @returns {string} the HTML
 */
function unitsBlock(home) {
  const town = app.town;
  const rows = home.units.map(function (unit) {
    const household = residentOf(town, home, unit);
    let who = '<span class="muted">empty</span>';
    if (household) {
      const size = membersOf(town, household).length;
      let peopleText = '1 person';
      if (size !== 1) {
        peopleText = `${size} people`;
      }
      who = `<span class="face" title="${peopleText} · wellbeing ${percentText(household.wb)}">${face(household.wb)}</span>${link(household.id)}`;
    }
    let conditionClass = '';
    if (unit.quality !== home.built) {
      conditionClass = ' class="bad-text"';
    }
    return `<tr><td>${unitName(home, unit)}</td><td class="num">${unit.bedrooms}</td><td class="num"><span${conditionClass}>${percentText(unit.condition)}</span></td><td>${qualityChip(unit.quality)}</td><td class="num">${priceText(unitRent(home, unit))}</td><td class="who">${who}</td></tr>`;
  });
  const occupied = home.units.filter(unit => residentOf(town, home, unit)).length;
  const head = '<tr><th>Unit</th><th class="num">Beds</th><th class="num">Cond.</th><th>Quality</th><th class="num">Rent</th><th>Lives here</th></tr>';
  return `<h3>Flats <small class="muted">${occupied} of ${home.cap} occupied · built ${qualityName(home.built)}</small></h3><table class="unit-list">${head}${rows.join('')}</table>`;
}

// ----- The outside world -----------------------------------------------------------------------------------------------

/**
 * The outside world's view: what the town sells and buys a day, what leaks out (profits, rent, savings), and the net.
 *
 * @param {object} world - the outside world's node
 * @returns {string} the HTML
 */
function renderWorldNode(world) {
  const sells = flowSum(world.outE, category => Boolean(WORLD.buys[category]));
  const buys = flowSum(world.inE, category => GOODS[category] && category !== 'shelter' && category !== 'labour');
  const leaks = flowSum(world.inE, category => ['dividends', 'shelter', 'savings'].includes(category));
  const net = sum(world.outE) - sum(world.inE);
  let html = `<h2><span class="em">🌍</span>Outside world</h2><p class="sub">Sells and buys any amount at world prices</p>`;
  html += tiles([
    [money(sells), 'town sells a day'],
    [money(buys), 'town buys a day'],
    [money(leaks), 'profits, rent & savings out'],
    [signedMoney(net), 'net into town'],
  ]);
  html += facts(['Prices and net trade for every good are on the Prices tab.']);
  /**
   * The outside world's takings of one category a day.
   *
   * @param {string} category - e.g. 'dividends'
   * @returns {number} in $
   */
  function outOfTown(category) {
    return flowSum(world.inE, other => other === category);
  }
  /**
   * What the outside world pays into town of one category a day.
   *
   * @param {string} category - e.g. 'investment'
   * @returns {number} in $
   */
  function intoTown(category) {
    return flowSum(world.outE, other => other === category);
  }
  html += facts([
    `Out of town: profits ${money(outOfTown('dividends'))} · rent ${money(outOfTown('shelter'))} · savings ${money(outOfTown('savings'))} a day`,
    `Into town: savings withdrawn ${money(intoTown('savings withdrawn'))} · investment ${money(intoTown('investment'))} a day`,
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
 * open, the ledger toggle splits rows, and the debug buttons run their action.
 *
 * @param {HTMLElement} container - the element holding the view
 * @param {function(): void} redraw - draws the view again (after a toggle or a debug action)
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
  for (const toggle of container.querySelectorAll('[data-split]')) {
    toggle.addEventListener('click', function () {
      splitLedger = !splitLedger;
      redraw();
    });
  }
  for (const button of container.querySelectorAll('[data-dbg]')) {
    button.addEventListener('click', function () {
      actions[button.dataset.dbg](app.town, button.dataset.id);
      afterAction();
      redraw();
    });
  }
}
