export function matchChange(game, current, next) {
  const reset = next.restart || next.table || (next.mode && next.mode !== current.mode)
    || (next.matchup && next.matchup !== current.matchup);
  if (!reset) return 'keep';
  return (game.match.isBreak && !game.inShot) || game.match.winner !== null ? 'start' : 'confirm';
}

export function createMatchSetup(dialog, levels, apply) {
  const modeButtons = [...dialog.querySelectorAll('[data-mode]')];
  const matchupButtons = [...dialog.querySelectorAll('[data-matchup]')];
  const level = dialog.querySelector('#setup-level');
  const submit = dialog.querySelector('#match-apply');
  level.replaceChildren(...Array.from(levels.options, option => option.cloneNode(true)));
  let current;
  let draft;

  function update() {
    for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.mode === draft.mode);
    for (const button of matchupButtons) button.setAttribute('aria-pressed', button.dataset.matchup === draft.matchup);
    level.parentElement.hidden = draft.matchup !== 'computer';
    dialog.querySelector('#setup-rule').textContent = draft.mode === 'eight'
      ? '清完自己的球组，再打进 8 号球。' : '先碰最小号球，合法打进 9 号球获胜。';
    const styles = { casual: '练习 · 优先尝试直接进球', club: '标准 · 兼顾走位与防守', pro: '高手 · 推演连续进球与翻袋' };
    dialog.querySelector('#setup-opponent').textContent = draft.matchup === 'local'
      ? '两人在这台设备上轮流出杆。' : styles[level.value];
    submit.textContent = draft.mode !== current.mode || draft.matchup !== current.matchup ? '切换并开球'
      : level.value !== current.level && draft.matchup === 'computer' ? '应用难度' : '继续本局';
  }

  for (const button of modeButtons) button.addEventListener('click', () => {
    draft.mode = button.dataset.mode;
    update();
  });
  for (const button of matchupButtons) button.addEventListener('click', () => {
    draft.matchup = button.dataset.matchup;
    update();
  });
  level.addEventListener('change', update);
  submit.addEventListener('click', () => {
    dialog.close();
    apply({ ...draft, level: draft.matchup === 'computer' ? level.value : current.level });
  });

  return (mode, matchup) => {
    current = { mode, matchup, level: levels.value };
    draft = { mode, matchup };
    level.value = current.level;
    update();
    dialog.showModal();
    modeButtons.find(button => button.dataset.mode === mode)?.focus({ preventScroll: true });
  };
}
