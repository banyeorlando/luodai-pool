import { planComputerShot } from './computer.js';
import { Physics } from './physics.js';
import { Match } from './rules.js';

self.onmessage = ({ data }) => {
  const match = Object.assign(new Match(data.match.mode), data.match);
  const physics = new Physics(data.balls, data.table);
  self.postMessage(planComputerShot({ match, physics }, Math.random, data.level, data.continuation));
};
