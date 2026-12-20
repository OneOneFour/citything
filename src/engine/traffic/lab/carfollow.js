// carfollow.js: How hard a vehicle accelerates or brakes (stage 4), by the Intelligent Driver Model: from its own
// speed, the gap to what is ahead and that thing's speed. Each cause of slowing (the vehicle ahead, a stop line, the
// end of the trip, a slower lane ahead) is a "leader" here, and the vehicle takes the lowest answer (vehicle.js).
// The parameters are per vehicle type, in traffic.jsonc vehicles.

// the hardest a vehicle brakes, m/s² (an emergency stop)
const HARDEST_BRAKING = 9;

/**
 * The acceleration on an open road: towards the desired speed, gently near it.
 *
 * @param {object} params - the vehicle type's settings (maxAcceleration, ...)
 * @param {number} speed - its speed, m/s
 * @param {number} desiredSpeed - the speed it aims for, m/s
 * @returns {number} m/s²
 */
export function freeAcceleration(params, speed, desiredSpeed) {
  if (desiredSpeed <= 0) {
    return -HARDEST_BRAKING;
  }
  const ratio = speed / desiredSpeed;
  return params.maxAcceleration * (1 - ratio * ratio * ratio * ratio);
}

/**
 * The acceleration behind something: the Intelligent Driver Model. The vehicle keeps a gap of minimumGap plus
 * timeHeadway seconds of travel, and brakes harder the faster it closes on what is ahead. It comes to rest exactly
 * minimumGap short of a thing that is standing still.
 *
 * @param {object} params - the vehicle type's settings
 * @param {number} speed - its speed, m/s
 * @param {number} desiredSpeed - the speed it aims for, m/s
 * @param {number} gap - metres from its front to the back of what is ahead (or to a stop line)
 * @param {number} leaderSpeed - the speed of what is ahead, m/s (0 for a stop line)
 * @returns {number} m/s², at least −HARDEST_BRAKING
 */
export function followingAcceleration(params, speed, desiredSpeed, gap, leaderSpeed) {
  if (gap <= 0.01) {
    return -HARDEST_BRAKING;
  }
  const closing = speed - leaderSpeed;
  const braking = 2 * Math.sqrt(params.maxAcceleration * params.comfortableBraking);
  const wanted = params.minimumGap + Math.max(0, speed * params.timeHeadway + speed * closing / braking);
  const ratio = wanted / gap;
  const acceleration = freeAcceleration(params, speed, desiredSpeed) - params.maxAcceleration * ratio * ratio;
  return Math.max(-HARDEST_BRAKING, acceleration);
}

/**
 * The deceleration needed to be down to a lower speed by a point ahead (a turn's limit), or the open-road
 * acceleration if already slow enough.
 *
 * @param {object} params - the vehicle type's settings
 * @param {number} speed - its speed, m/s
 * @param {number} desiredSpeed - the speed it aims for now, m/s
 * @param {number} distance - metres to where the lower limit starts
 * @param {number} lowerSpeed - the limit there, m/s
 * @returns {number} m/s²
 */
export function slowingForAcceleration(params, speed, desiredSpeed, distance, lowerSpeed) {
  if (speed <= lowerSpeed) {
    return freeAcceleration(params, speed, desiredSpeed);
  }
  return Math.max(-HARDEST_BRAKING, (lowerSpeed * lowerSpeed - speed * speed) / (2 * Math.max(1, distance)));
}

/**
 * How far a vehicle needs to stop comfortably from a speed.
 *
 * @param {object} params - the vehicle type's settings
 * @param {number} speed - m/s
 * @returns {number} metres
 */
export function stoppingDistance(params, speed) {
  return speed * speed / (2 * params.comfortableBraking);
}
