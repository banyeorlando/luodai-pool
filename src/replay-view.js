import { ReplayPlayback, replayFrame } from './shot-replay.js';
import { describeSpin } from './shot-motion.js';

function pocketDescent(shot) {
  const first = shot.events.pocketed[0];
  if (first === undefined) return Infinity;
  const ball = shot.frames[0].balls.findIndex(({ id }) => id === first);
  const confirmed = shot.pocketTimes[first];
  const aboveSlate = shot.frames.findLastIndex(frame => frame.time < confirmed && frame.balls[ball].height >= 0);
  return shot.frames[aboveSlate + 1]?.time ?? confirmed;
}

export function createReplayView(panel, { onChange, onClose, onImpact, onInterrupt }) {
  const byId = id => panel.querySelector('#' + id);
  const play = byId('replay-play');
  const scrub = byId('replay-time');
  const rate = byId('replay-speed');
  const picker = byId('replay-clip');
  const clock = byId('replay-time-value');
  const trail = byId('replay-trail');
  const marks = [...panel.querySelectorAll('[data-replay-mark]')];
  let playback = null;
  let clips = [];

  function updateControls() {
    const { time, shot, playing } = playback;
    const fraction = time / shot.duration;
    scrub.value = Math.round(fraction * 1000);
    scrub.style.setProperty('--fill', fraction * 100 + '%');
    clock.value = time.toFixed(2) + ' / ' + shot.duration.toFixed(2) + ' s';
    const spoken = time.toFixed(1) + ' 秒，共 ' + shot.duration.toFixed(1) + ' 秒';
    if (scrub.getAttribute('aria-valuetext') !== spoken) scrub.setAttribute('aria-valuetext', spoken);
    const action = playing ? '暂停' : time >= shot.duration ? '重播' : '播放';
    if (play.textContent !== action) play.textContent = action;
  }

  function load(index) {
    onInterrupt?.();
    const { shot } = clips[index];
    playback = new ReplayPlayback(shot, Number(rate.value));
    const { launchSpeed, distance, apex } = shot.metrics;
    const measuredCue = shot.stroke.motion?.speed;
    byId('replay-cue-metric').hidden = measuredCue === undefined;
    if (measuredCue !== undefined) byId('replay-cue-speed').textContent = measuredCue.toFixed(2) + ' m/s';
    byId('replay-strike').textContent = describeSpin(shot.stroke.spin);
    byId('replay-launch-speed').textContent = launchSpeed.toFixed(2) + ' m/s';
    const crossed = shot.events.breakLineBalls;
    byId('replay-break-metric').hidden = !crossed;
    if (crossed) byId('replay-break-crossings').textContent = crossed.length + ' 颗';
    byId('replay-travel').textContent = distance.toFixed(2) + ' m';
    byId('replay-apex').textContent = (apex * 100).toFixed(1) + ' cm';
    const times = {
      impact: shot.impactAt,
      contact: shot.firstContact?.time,
      rail: shot.impacts.find(event => event.kind === 'rail')?.time,
      pocket: pocketDescent(shot),
    };
    for (const marker of marks) {
      const time = times[marker.dataset.replayMark];
      marker.hidden = !Number.isFinite(time);
      marker.value = time ?? '';
    }
    updateControls();
    onChange();
  }

  function close() {
    if (!playback) return;
    panel.hidden = true;
    playback = null;
    clips = [];
    onClose();
  }

  const seek = (time) => {
    onInterrupt?.();
    playback.playing = false;
    playback.seek(time);
    updateControls();
    onChange();
  };
  for (const mark of marks) mark.addEventListener('click', () => seek(Number(mark.value)));
  scrub.addEventListener('input', () => seek(Number(scrub.value) / 1000 * playback.shot.duration));
  picker.addEventListener('change', () => load(Number(picker.value)));
  rate.addEventListener('change', () => {
    onInterrupt?.();
    playback.rate = Number(rate.value);
  });
  trail.addEventListener('click', () => {
    trail.setAttribute('aria-pressed', trail.getAttribute('aria-pressed') !== 'true');
    onChange();
  });
  play.addEventListener('click', () => {
    onInterrupt?.();
    if (playback.time >= playback.shot.duration) playback.seek(0);
    playback.playing = !playback.playing;
    updateControls();
    onChange();
  });
  byId('replay-close').addEventListener('click', close);

  return {
    get active() { return Boolean(playback); },
    get playing() { return Boolean(playback?.playing); },
    open(recordings) {
      if (!recordings.length) return;
      clips = recordings;
      picker.replaceChildren(...clips.map(({ label }, index) => {
        const item = document.createElement('option');
        item.value = index;
        item.textContent = label;
        return item;
      }));
      picker.hidden = clips.length < 2;
      panel.hidden = false;
      load(0);
    },
    close,
    tick(dt) {
      if (!playback.playing || dt <= 0) return false;
      for (const event of playback.tick(dt))
        onImpact(event, (event.time - playback.shot.impactAt) / playback.rate, playback.rate);
      updateControls();
      return true;
    },
    frame() {
      const { shot, time } = playback;
      return {
        ...replayFrame(shot, time),
        replayTrail: trail.getAttribute('aria-pressed') === 'true' ? shot.cuePath : null,
      };
    },
  };
}
