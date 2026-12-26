const THINK_SECONDS = 0.4;
const AIM_SECONDS = 0.42;

export class ComputerTurn {
  #game;
  #planner;
  #elapsed = 0;
  #plan = null;
  #decision = null;
  #startAngle = 0;
  #angleDelta = 0;
  #continuation = [];

  constructor(game, planner) {
    this.#game = game;
    this.#planner = planner;
    this.phase = 'idle';
  }

  get plannedPower() {
    return this.#plan?.power ?? null;
  }

  get plannedSpin() {
    return this.#plan?.spin ?? null;
  }

  get plannedPitch() {
    return this.#plan?.pitch ?? 0;
  }

  update(dt, { paused = false } = {}) {
    const game = this.#game;
    const computerPlaying = game.match.turn === 1 && game.match.winner === null;
    if (!computerPlaying || game.inShot) {
      if (!computerPlaying) this.#continuation = [];
      this.#reset();
      return null;
    }
    if (paused || !Number.isFinite(dt) || dt <= 0) return null;

    if (this.phase === 'idle') {
      this.phase = 'thinking';
      const decision = { ready: false, plan: null };
      this.#decision = decision;
      const result = this.#planner(game, this.#continuation);
      const receive = (plan) => Object.assign(decision, { ready: true, plan });
      if (typeof result?.then === 'function') result.then(receive, () => receive(null));
      else receive(result);
      return this.phase;
    }

    this.#elapsed += Math.min(dt, 0.12);
    if (this.phase === 'thinking') {
      if (this.#elapsed < THINK_SECONDS || !this.#decision.ready) return null;
      const { plan } = this.#decision;
      if (!plan || !Number.isFinite(plan.angle) || !Number.isFinite(plan.power) || plan.power <= 0
        || (game.match.ballInHand && !game.placeCue(plan.placement))
        || (game.match.isBreak && plan.placement && !game.placeBreakCue(plan.placement))) {
        this.#reset();
        return null;
      }

      this.#elapsed = 0;
      this.#plan = plan;
      this.#startAngle = game.angle;
      const delta = plan.angle - game.angle;
      this.#angleDelta = Math.atan2(Math.sin(delta), Math.cos(delta));
      this.phase = 'aiming';
      return this.phase;
    }

    const progress = Math.min(1, this.#elapsed / AIM_SECONDS);
    const ease = progress * progress * (3 - 2 * progress);
    game.angle = this.#startAngle + this.#angleDelta * ease;
    if (progress < 1) return null;

    const { angle, power, spin, pitch, continuation = [] } = this.#plan;
    game.angle = angle;
    this.#reset();
    if (!game.shoot(power, spin, 0, pitch)) return null;
    this.#continuation = continuation;
    return 'shot';
  }

  #reset() {
    this.phase = 'idle';
    this.#elapsed = 0;
    this.#plan = null;
    this.#decision = null;
  }
}
