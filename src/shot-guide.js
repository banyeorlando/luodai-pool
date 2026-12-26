import { Physics, PHYSICS_STEP } from './physics.js';

function point(ball) {
  return { x: ball.x, z: ball.z, height: Math.max(0, ball.height) };
}

function append(path, ball, minimum = 0) {
  const last = path.at(-1);
  if (!last || Math.hypot(last.x - ball.x, last.z - ball.z, last.height - Math.max(0, ball.height)) > minimum) {
    path.push(point(ball));
  }
}

export function* traceShotGuide(physics, angle, stroke) {
  const probe = new Physics(physics.balls, physics.table);
  if (!probe.shoot(angle, stroke.power, stroke.spin, stroke)) return null;
  const cue = probe.cue;
  const approach = [point(cue)];
  const cuePath = [];
  const objectPath = [];
  const bankPath = [];
  let target = null;
  let targetPath = null;
  probe.onContact = (ball, other) => {
    const touchesCue = ball === cue || other === cue;
    if (touchesCue) append(target ? cuePath : approach, cue);
    if (!target && touchesCue && other) {
      target = ball === cue ? other : ball;
      targetPath = objectPath;
      append(cuePath, cue);
      append(objectPath, target);
    } else if (targetPath && (ball === target || other === target)) {
      append(targetPath, target);
      if (!other && targetPath === objectPath) {
        targetPath = bankPath;
        append(bankPath, target);
      } else {
        // End the target line at the next obstruction or the second cushion.
        targetPath = null;
      }
    }
  };
  for (let step = 1; probe.moving && step <= 60 / PHYSICS_STEP; step++) {
    probe.step();
    if (step % 8 === 0) {
      if (!cue.pocketed) append(target ? cuePath : approach, cue, 0.018);
      if (targetPath && !target.pocketed) append(targetPath, target, 0.018);
    }
    // The live view can spread a long shot across animation frames while the mouse moves.
    if (step % 24 === 0) yield;
  }
  append(target ? cuePath : approach, cue);
  if (targetPath) append(targetPath, target);
  return {
    approach, cuePath, objectPath, bankPath, hit: target?.id ?? null,
    stop: !probe.moving && !cue.pocketed ? point(cue) : null,
    cuePocket: probe.events.pocketByBall[0] ?? null,
    objectPocket: probe.events.pocketByBall[target?.id] ?? null,
    offTable: cue.offTable, illegalJump: probe.events.illegalJump,
  };
}

// A partial prediction has no new geometry to display. Allow the frame loop
// to skip a redundant draw until a slice completes, even for a null guide.
export function advanceGuide(preview, budgetMs = 3) {
  if (!preview?.trace) return false;
  const until = performance.now() + budgetMs;
  do {
    const part = preview.trace.next();
    if (part.done) {
      preview.prediction = part.value;
      preview.trace = null;
      return true;
    }
  } while (performance.now() < until);
  return false;
}
