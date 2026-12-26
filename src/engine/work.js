// work.js: Why people are out of work (stage 5c). Every person without a job is in exactly one group, by the first of
// these that is true of them, so the groups add up to the number the bar shows (outOfWorkCount):
//   partnerWorks   someone else in their household has a job: the household has a wage and stays in town
//   justArrived    their household came to town less than migration.leaving.settleHours ago
//   noJob          no job is open anywhere in town
//   cantReach      jobs are open, but there is no way from their home to any of them
//   looking        a job they could get to is open: each day most people looking take one, as long as there are enough
// Everyone without a job looks for one, whatever their group (households.js lookForWork).
//
// It sits beside status.js because it reads the roads (who can reach a job) as well as the economy. It is read-only and
// keeps no state.

import { householdOf, membersOf, people, vacancies } from './core/queries.js';
import { bestJob, justArrived } from './economy/households.js';

/** The reasons a person is out of work, in the order they are tried. */
export const OUT_OF_WORK_REASONS = ['partnerWorks', 'justArrived', 'noJob', 'cantReach', 'looking'];

/**
 * Why a person without a job has none: the first reason that is true of them.
 *
 * @param {Town} town - the simulation state
 * @param {Person} person - someone without a job
 * @returns {string} one of OUT_OF_WORK_REASONS
 */
export function whyOutOfWork(town, person) {
  const household = householdOf(town, person);
  if (membersOf(town, household).some(member => member.job)) {
    return 'partnerWorks';
  }
  if (justArrived(town, household)) {
    return 'justArrived';
  }
  const openLines = vacancies(town);
  if (!openLines.length) {
    return 'noJob';
  }
  if (!bestJob(town, household, openLines)) {
    return 'cantReach';
  }
  return 'looking';
}

/**
 * Everyone out of work, by why.
 *
 * @param {Town} town - the simulation state
 * @returns {Array<{reason: string, people: Array<Person>}>} the groups with someone in them, in the reasons' order
 */
export function outOfWorkByReason(town) {
  const groups = new Map(OUT_OF_WORK_REASONS.map(reason => [reason, []]));
  for (const person of people(town)) {
    if (!person.job) {
      groups.get(whyOutOfWork(town, person)).push(person);
    }
  }
  return [...groups].filter(([, found]) => found.length > 0).map(([reason, found]) => ({ reason, people: found }));
}
