// town-index.js: The town's indexes, kept up to date as the town changes, so no review has to scan every agent: who
// works on each production line, who lives in each unit of each home, how many live in each home, which lines have an
// open job, which rented homes have room, and who is out of work. Nodes tell the index when a tracked field changes
// (entities.js); the index updates only what that change touches.
//
// Lists that change only when the town's membership changes (a node added or gone, a business opening or closing, an
// owner or quality changing) are cached in groups and worked out again on first use after such a change.

/**
 * The key a household's place is indexed under: its home's id and its unit's index.
 *
 * @param {string} homeId - the home building's id
 * @param {number} unitIndex - the unit's index in the building
 * @returns {string} e.g. 'n12#3'
 */
export function unitKey(homeId, unitIndex) {
  return homeId + '#' + unitIndex;
}

/**
 * The town's indexes (see the top of this file).
 */
export class TownIndex {
  constructor() {
    // cached lists, by group: dropped when something they depend on changes
    this.cache = new Map();
    // production line id → its staff (people), in the order they joined
    this.staffByLine = new Map();
    // '<home id>#<unit index>' → the household living there
    this.residentByUnit = new Map();
    // home id → how many households live there
    this.occupantCount = new Map();
    // lines of open businesses that want more staff than they have, and rented homes with room
    this.vacantLines = new Set();
    this.freeRentals = new Set();
    // people in town without a job
    this.outOfWork = new Set();
    // set when two households were found in one unit while moving: the next homes query rebuilds those indexes
    this.homesDirty = false;
    // every node and line known to the index, by id (set by town.js)
    this.byId = null;
  }

  /**
   * Drop every cached list.
   *
   * @returns {void}
   */
  invalidate() {
    this.cache.clear();
  }

  /**
   * The cached value for a list, computing it if there's none since the last change to the town's membership.
   *
   * @param {string} key - names the list, e.g. 'households'
   * @param {function(): *} compute - works the value out from scratch
   * @returns {*} the value
   */
  get(key, compute) {
    let value = this.cache.get(key);
    if (value === undefined) {
      value = compute();
      this.cache.set(key, value);
    }
    return value;
  }

  /**
   * A node or line has just been added to the town: put it in the indexes.
   *
   * @param {Entity|ProductionLine} node - the new node or line
   * @returns {void}
   */
  register(node) {
    Object.defineProperty(node, '_registered', { value: true, writable: true, enumerable: false });
    this.invalidate();
    if (node.kind === 'person' && !node.gone) {
      if (node.job) {
        this.addStaff(node, node.job);
      } else {
        this.outOfWork.add(node);
      }
    } else if (node.kind === 'household' && !node.gone) {
      this.placeHousehold(node);
    } else if (node.kind === 'residence') {
      this.refreshFreeRental(node);
    } else if (node.business) {
      this.refreshVacancy(node);
    }
  }

  /**
   * A tracked field of a node or line has changed (entities.js): update what depends on it.
   *
   * @param {Entity|ProductionLine} node - the node or line
   * @param {string} field - the field's name
   * @param {*} oldValue - its value before
   * @returns {void}
   */
  changed(node, field, oldValue) {
    if (!node._registered) {
      return;
    }
    if (field === 'job') {
      this.personChangedJob(node, oldValue);
    } else if (field === 'wanted') {
      this.refreshVacancy(node);
    } else if (field === 'home' || field === 'unit') {
      this.placeHousehold(node);
    } else if (field === 'gone') {
      this.invalidate();
      this.nodeWentOrCame(node);
    } else if (field === 'open') {
      this.invalidate();
      for (const line of node.lines || []) {
        this.refreshVacancy(line);
      }
    } else {
      // owner, landlord, quality, tenure: lists of who sells what and who owns what
      this.invalidate();
      if (node.kind === 'residence') {
        this.refreshFreeRental(node);
      }
    }
  }

  /**
   * A node has gone (or, in a test, come back): take it out of (or put it back in) the indexes.
   *
   * @param {Entity} node - the node
   * @returns {void}
   */
  nodeWentOrCame(node) {
    if (node.kind === 'person') {
      if (node.gone) {
        if (node.job) {
          this.removeStaff(node, node.job);
        }
        this.outOfWork.delete(node);
      } else if (node.job) {
        this.addStaff(node, node.job);
      } else {
        this.outOfWork.add(node);
      }
    } else if (node.kind === 'household') {
      this.placeHousehold(node);
    } else if (node.kind === 'residence') {
      this.refreshFreeRental(node);
    } else if (node.kind === 'firm') {
      for (const line of node.lines) {
        this.refreshVacancy(line);
      }
    }
  }

  /**
   * A person has changed job (or lost theirs): move them between staff lists and the out-of-work set.
   *
   * @param {Person} person - the person
   * @param {string|null} oldJob - the line they worked on before
   * @returns {void}
   */
  personChangedJob(person, oldJob) {
    if (person.gone) {
      return;
    }
    if (oldJob) {
      this.removeStaff(person, oldJob);
    } else {
      this.outOfWork.delete(person);
    }
    if (person.job) {
      this.addStaff(person, person.job);
    } else {
      this.outOfWork.add(person);
    }
  }

  /**
   * Adds a person to a line's staff.
   *
   * @param {Person} person - the person
   * @param {string} lineId - the line's id
   * @returns {void}
   */
  addStaff(person, lineId) {
    if (!this.staffByLine.has(lineId)) {
      this.staffByLine.set(lineId, []);
    }
    this.staffByLine.get(lineId).push(person);
    this.refreshVacancy(this.byId[lineId]);
  }

  /**
   * Takes a person off a line's staff.
   *
   * @param {Person} person - the person
   * @param {string} lineId - the line's id
   * @returns {void}
   */
  removeStaff(person, lineId) {
    const staff = this.staffByLine.get(lineId);
    if (staff) {
      const at = staff.indexOf(person);
      if (at >= 0) {
        staff.splice(at, 1);
      }
    }
    this.refreshVacancy(this.byId[lineId]);
  }

  /**
   * Whether a line has an open job: its business is open and it wants more staff than it has. Updates the set.
   *
   * @param {ProductionLine} line - the line
   * @returns {void}
   */
  refreshVacancy(line) {
    if (!line || !line.business) {
      return;
    }
    const staff = this.staffByLine.get(line.id);
    const count = staff ? staff.length : 0;
    const open = line.business.open && !line.business.gone;
    if (open && line.wanted > count) {
      this.vacantLines.add(line);
    } else {
      this.vacantLines.delete(line);
    }
  }

  /**
   * Whether a rented home has room for another household. Updates the set.
   *
   * @param {Home} home - the home building
   * @returns {void}
   */
  refreshFreeRental(home) {
    if (!home || home.kind !== 'residence') {
      return;
    }
    const living = this.occupantCount.get(home.id) || 0;
    if (!home.gone && home.tenure === 'rent' && living < home.cap) {
      this.freeRentals.add(home);
    } else {
      this.freeRentals.delete(home);
    }
  }

  /**
   * Puts a household at its current place in the indexes (after it moved, arrived or left): out of the unit it was
   * indexed at, into its home and unit now (if it is still in town).
   *
   * @param {Household} household - the household
   * @returns {void}
   */
  placeHousehold(household) {
    const before = household._indexedAt;
    if (before) {
      if (this.residentByUnit.get(before.key) === household) {
        this.residentByUnit.delete(before.key);
      }
      this.occupantCount.set(before.home, (this.occupantCount.get(before.home) || 1) - 1);
      this.refreshFreeRental(this.byId[before.home]);
    }
    let now = null;
    if (!household.gone && household.home != null && household.unit != null) {
      now = { key: unitKey(household.home, household.unit), home: household.home };
      const someoneElse = this.residentByUnit.get(now.key);
      if (someoneElse && someoneElse !== household) {
        this.homesDirty = true;
      }
      this.residentByUnit.set(now.key, household);
      this.occupantCount.set(now.home, (this.occupantCount.get(now.home) || 0) + 1);
      this.refreshFreeRental(this.byId[now.home]);
    }
    Object.defineProperty(household, '_indexedAt', { value: now, writable: true, enumerable: false, configurable: true });
  }

  /**
   * Rebuilds who lives where from every household, if a move ever put two households in one unit for a moment.
   *
   * @param {Array<Household>} allHouseholds - every household still in town
   * @param {Array<Home>} allHomes - every home building
   * @returns {void}
   */
  rebuildHomesIfNeeded(allHouseholds, allHomes) {
    if (!this.homesDirty) {
      return;
    }
    this.homesDirty = false;
    this.residentByUnit.clear();
    this.occupantCount.clear();
    for (const household of allHouseholds) {
      const key = unitKey(household.home, household.unit);
      this.residentByUnit.set(key, household);
      this.occupantCount.set(household.home, (this.occupantCount.get(household.home) || 0) + 1);
      Object.defineProperty(household, '_indexedAt', {
        value: { key, home: household.home }, writable: true, enumerable: false, configurable: true,
      });
    }
    for (const home of allHomes) {
      this.refreshFreeRental(home);
    }
  }
}
