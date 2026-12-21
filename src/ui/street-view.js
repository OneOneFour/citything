// street-view.js: What the page shows of the street day. Everyone's position at the moment being drawn
// (app.streetTime) is worked out once per frame and shared: the map draws the walkers and the counts of people inside
// buildings from it, hover and click find walkers in it, and the cards list who is inside a place from it. (Positions
// for 5,000 people take a few milliseconds, so working them out twice a frame would cost the frame rate.) Also the
// street time and what people are doing, in plain words.

import { isRoadOut, minuteOfDay, people, personPosition } from '../engine/index.js';
import { app } from './state.js';
import { nameOf } from './format.js';

// the positions worked out last, and for what
const cache = {
  town: null,
  time: NaN,
  everyone: null,
  positions: null,
};

/**
 * Everyone's position at a moment, worked out once.
 *
 * @typedef {object} StreetPositions
 * @property {Array<{person: Person, position: PersonPosition}>} walkers - everyone walking
 * @property {Map<string, number>} inside - building id → people inside
 * @property {Map<string, PersonPosition>} byPerson - person id → where they are
 */

/**
 * Everyone's position at the moment being drawn, worked out once per moment (and again if people come or go).
 *
 * @returns {StreetPositions} the positions
 */
export function positionsNow() {
  const town = app.town;
  const everyone = people(town);
  const time = app.streetTime;
  if (cache.town === town && cache.time === time && cache.everyone === everyone && cache.positions) {
    return cache.positions;
  }
  const positions = { walkers: [], inside: new Map(), byPerson: new Map() };
  for (const person of everyone) {
    const position = personPosition(town, person, time);
    positions.byPerson.set(person.id, position);
    if (position.moving) {
      positions.walkers.push({ person, position });
    } else if (position.place) {
      positions.inside.set(position.place, (positions.inside.get(position.place) || 0) + 1);
    }
  }
  cache.town = town;
  cache.time = time;
  cache.everyone = everyone;
  cache.positions = positions;
  return positions;
}

/**
 * Where one person is at the moment being drawn.
 *
 * @param {Person} person - the person
 * @returns {PersonPosition|null} where they are, or null for someone the street doesn't know yet
 */
export function positionOfPerson(person) {
  return positionsNow().byPerson.get(person.id) || null;
}

/**
 * Who is inside a building at the moment being drawn, and why.
 *
 * @param {string} placeId - the building's id
 * @returns {Array<{person: Person, position: PersonPosition}>} the people inside, by name
 */
export function insidePlaceNow(placeId) {
  const town = app.town;
  const inside = [];
  for (const [personId, position] of positionsNow().byPerson) {
    if (!position.moving && position.place === placeId) {
      inside.push({ person: town.byId[personId], position });
    }
  }
  inside.sort((a, b) => a.person.name.localeCompare(b.person.name));
  return inside;
}

/**
 * A street minute as a time of day: "07:45".
 *
 * @param {number} minute - street minutes since the town began
 * @returns {string} the time
 */
export function clockText(minute) {
  const ofDay = Math.floor(minuteOfDay(minute));
  const hours = Math.floor(ofDay / 60);
  const minutes = ofDay % 60;
  return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');
}

/**
 * A place on the street in words: a building's name, or "the road out" for a gateway.
 *
 * @param {string} placeId - a building's or gateway's id
 * @returns {string} its name
 */
export function placeName(placeId) {
  if (isRoadOut(app.town, placeId)) {
    return 'the road out';
  }
  return nameOf(placeId);
}

// what each purpose is, in a few words: the walk there, and the stay
const PURPOSE_WORDS = {
  work: { walk: 'to work', stay: 'working' },
  breakfast: { walk: 'for breakfast', stay: 'having breakfast' },
  lunch: { walk: 'for lunch', stay: 'having lunch' },
  dinner: { walk: 'for dinner', stay: 'having dinner' },
  groceries: { walk: 'for groceries', stay: 'buying groceries' },
  coffee: { walk: 'for a coffee', stay: 'having a coffee' },
  shopping: { walk: 'to shop', stay: 'shopping' },
  home: { walk: 'home', stay: 'at home' },
};

/**
 * What a stop or a walk is for, in a few words: "to work", "for lunch", "home".
 *
 * @param {string} purpose - 'work', 'breakfast', 'lunch', 'dinner', 'groceries', 'coffee', 'shopping' or 'home'
 * @returns {string} the words
 */
export function purposeText(purpose) {
  const words = PURPOSE_WORDS[purpose];
  if (words) {
    return words.walk;
  }
  return purpose;
}

/**
 * Why someone is inside a place, in a word or two: "working", "having lunch", "shopping".
 *
 * @param {string} purpose - what they're there for
 * @returns {string} the words
 */
export function stayText(purpose) {
  const words = PURPOSE_WORDS[purpose];
  if (words) {
    return words.stay;
  }
  return purpose;
}

/**
 * What someone is doing, in plain words: "walking to work at Corner Grocery", "driving home", "having lunch at the
 * Diner", "at home".
 *
 * @param {PersonPosition} position - where they are and what they're doing
 * @param {function(string): string} placeText - a place's id in words (its name, or a link to it)
 * @returns {string} the words
 */
export function doingText(position, placeText) {
  const purpose = position.purpose;
  if (position.moving) {
    // stage 5: a leg is walked or driven (the household's drive preference)
    let going = 'walking';
    if (position.driving) {
      going = 'driving';
    }
    if (isRoadOut(app.town, position.from)) {
      return `arriving in town, ${going} in from the road out to their new home, ${placeText(position.place)}`;
    }
    if (purpose === 'home') {
      return `${going} home`;
    }
    if (purpose === 'work') {
      return `${going} to work at ${placeText(position.place)}`;
    }
    return `${going} to ${placeText(position.place)} ${purposeText(purpose)}`;
  }
  if (purpose === 'home') {
    return 'at home';
  }
  return `${stayText(purpose)} at ${placeText(position.place)}`;
}
