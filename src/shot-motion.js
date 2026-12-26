export const REST_GAP = 0.014;

export const FOLLOW_THROUGH_SECONDS = 0.145;

export function describeSpin({ x, y }) {
  const vertical = y > 0 ? '高杆' : y < 0 ? '低杆' : '';
  const side = x > 0 ? '右塞' : x < 0 ? '左塞' : '';
  return vertical + side || '中杆';
}

export function gapOnCurve(points, time) {
  if (time <= points[0].time) return points[0].gap;
  for (let index = 1; index < points.length; index++) {
    const to = points[index];
    if (to.time < time) continue;
    const from = points[index - 1];
    const fraction = (time - from.time) / (to.time - from.time);
    return from.gap + fraction * (to.gap - from.gap);
  }
  return points.at(-1).gap;
}

export function strokeGapAt(stroke, elapsed) {
  if (stroke.motion && elapsed < stroke.impactAt) return gapOnCurve(stroke.motion.points, elapsed);
  const maxGap = REST_GAP + 0.034 + 0.124 * stroke.power;
  if (elapsed < stroke.pullTime) {
    const progress = elapsed / stroke.pullTime;
    return stroke.startGap + (maxGap - stroke.startGap) * progress * progress * (3 - 2 * progress);
  }
  if (elapsed < stroke.impactAt) {
    const progress = (elapsed - stroke.pullTime) / (stroke.impactAt - stroke.pullTime);
    return maxGap * (1 - progress * progress);
  }
  const followThrough = (elapsed - stroke.impactAt) / FOLLOW_THROUGH_SECONDS;
  return followThrough >= 1 ? null
    : -(0.016 + 0.036 * stroke.power) * (1 - Math.exp(-7 * followThrough));
}

export function cueClearance(stroke, gap, cue) {
  if (gap >= 0 || cue.pocketed) return gap;
  const { x, z, angle, pitch } = stroke;
  const advance = (cue.x - x) * Math.cos(angle) + (cue.z - z) * Math.sin(angle);
  const alongCue = advance * Math.cos(pitch) - cue.height * Math.sin(pitch);
  return Math.max(gap, -Math.max(0, alongCue));
}
