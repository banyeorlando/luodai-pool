import { GRAVITY } from './airborne.js';
import { PHYSICS_STEP, Physics } from './physics.js';
import { TABLE_RESPONSE_LIMITS, withTableResponse } from './table.js';

export const ROLL_TEST_SPEED = 0.55;
export const CUSHION_TEST_SPEED = 1.2;
export const DROP_TEST_HEIGHT = 0.20;

export function runTableProbe(table, kind) {
  const { length, radius } = table;
  const startX = kind === 'roll' ? -1 : kind === 'cushion' ? length / 2 - radius - 0.016 : 0;
  const physics = new Physics([{ id: 0, x: startX, z: 0 }], table);
  const { cue } = physics;
  if (kind === 'drop') {
    cue.height = DROP_TEST_HEIGHT;
  } else {
    cue.vx = kind === 'roll' ? ROLL_TEST_SPEED : CUSHION_TEST_SPEED;
    cue.wz = -cue.vx / radius;
  }
  physics.moving = true;

  const samples = [];
  let value = null;
  let contactTime = null;
  const record = () => {
    const { x, z, height, vx, vy, vz } = cue;
    samples.push({ time: physics.shotTime, x, z, height, vx, vy, vz });
  };
  record();
  for (let step = 1; physics.moving && step * PHYSICS_STEP < 12; step++) {
    const { vx, vy, height } = cue;
    physics.advance(PHYSICS_STEP);
    if (kind === 'cushion' && value === null && vx > 0 && cue.vx < 0) {
      value = -cue.vx / (vx - physics.response.rolling * PHYSICS_STEP);
      contactTime = physics.shotTime;
    }
    if (kind === 'drop' && vy < 0 && cue.vy > 0) contactTime = physics.shotTime;
    if (kind === 'drop' && vy > 0 && cue.vy <= 0) value = height + vy ** 2 / (2 * GRAVITY);
    const finished = kind === 'drop' ? value !== null
      : kind === 'cushion' ? contactTime !== null && physics.shotTime - contactTime >= 0.37
        : false;
    if (step % 4 === 0 || finished || !physics.moving || contactTime === physics.shotTime) record();
    if (finished) break;
  }
  return { kind, value: kind === 'roll' ? cue.x - startX : value, samples, contactTime };
}

export function fitTableMeasurements(table, measured) {
  const errors = {};
  const { roll, rollSpeed = ROLL_TEST_SPEED, cushion, drop } = measured;
  let fitted = table;
  if (roll != null) {
    const [minimum, maximum] = TABLE_RESPONSE_LIMITS.rolling;
    const rolling = rollSpeed ** 2 / (2 * roll);
    if (!Number.isFinite(rollSpeed) || rollSpeed <= 0) {
      errors.roll = '起始滚速须为正数。';
    } else if (!Number.isFinite(rolling) || rolling < minimum || rolling > maximum) {
      const shortest = Math.ceil(500 * rollSpeed ** 2 / maximum) / 10;
      const longest = Math.floor(500 * rollSpeed ** 2 / minimum) / 10;
      errors.roll = `滚停距离须在 ${shortest}–${longest} cm。`;
    } else {
      fitted = withTableResponse(fitted, { rolling });
    }
  }
  if (cushion != null) {
    let [left, right] = TABLE_RESPONSE_LIMITS.cushion;
    const sample = value => runTableProbe(withTableResponse(fitted, { cushion: value }), 'cushion').value;
    const minimum = sample(left);
    const maximum = sample(right);
    if (!Number.isFinite(cushion) || cushion < minimum || cushion > maximum) {
      errors.cushion = `回库速度比须在 ${Math.ceil(minimum * 1000) / 10}–${Math.floor(maximum * 1000) / 10}%。`;
    } else {
      for (let step = 0; step < 24; step++) {
        const middle = (left + right) / 2;
        if (sample(middle) < cushion) left = middle;
        else right = middle;
      }
      fitted = withTableResponse(fitted, { cushion: (left + right) / 2 });
    }
  }
  if (drop != null) {
    const [minimum, maximum] = TABLE_RESPONSE_LIMITS.bed;
    const bed = Math.sqrt(drop / DROP_TEST_HEIGHT);
    if (!Number.isFinite(bed) || bed < minimum || bed > maximum) {
      const shortest = Math.ceil(1000 * DROP_TEST_HEIGHT * minimum ** 2) / 10;
      const longest = Math.floor(1000 * DROP_TEST_HEIGHT * maximum ** 2) / 10;
      errors.drop = `首次弹起高度须在 ${shortest}–${longest} cm。`;
    } else {
      fitted = withTableResponse(fitted, { bed });
    }
  }
  return { table: Object.keys(errors).length ? table : fitted, errors };
}

export function probeCsv(table, probes) {
  const rows = ['table,test,time_s,x_m,z_m,height_m,vx_m_s,vy_m_s,vz_m_s,rolling_m_s2,cushion_e,bed_e'];
  const settings = [table.response.rolling, table.response.cushion, table.response.bed];
  for (const { kind, samples } of probes) {
    for (const { time, x, z, height, vx, vy, vz } of samples) {
      rows.push([table.id, kind, ...[time, x, z, height, vx, vy, vz, ...settings].map(value => value.toFixed(6))].join(','));
    }
  }
  return rows.join('\n') + '\n';
}
