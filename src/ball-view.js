import { ballLocation } from './table-hud.js';

const colors = ['#faf6de', '#e5ad26', '#285ed7', '#d43936', '#7534a6', '#e87023', '#168b59', '#942f3e', '#1a1c22'];

export function ballColor(id) {
  return colors[id > 8 ? id - 8 : id];
}

export function ballName(id) {
  return id ? id + ' 号球' : '母球';
}

function ballFace(id) {
  const face = document.createElement('span');
  face.className = id > 8 ? 'ball striped' : 'ball';
  face.style.setProperty('--ball-color', ballColor(id));
  face.setAttribute('aria-hidden', 'true');
  if (id) {
    const number = document.createElement('b');
    number.textContent = id;
    face.append(number);
  }
  return face;
}

export function showBalls(list, ids, { game, targets = [], onAim } = {}) {
  list.replaceChildren(...ids.map(id => {
    const item = document.createElement('li');
    const legal = targets.includes(id);
    if (legal && targets.length === 1) item.setAttribute('aria-current', 'true');
    if (legal && onAim) {
      const aim = document.createElement('button');
      aim.type = 'button';
      const label = '瞄准 ' + ballName(id);
      const location = ballLocation(game, id);
      aim.setAttribute('aria-label', label);
      aim.setAttribute('aria-description', location);
      aim.title = label + ' · ' + location;
      aim.append(ballFace(id));
      aim.addEventListener('click', () => onAim(id));
      item.append(aim);
    } else {
      item.setAttribute('aria-label', ballName(id));
      item.append(ballFace(id));
    }
    return item;
  }));
}

export function createBallPicker(container, onPick) {
  const buttons = Array.from({ length: 16 }, (_, id) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.append(ballFace(id));
    button.addEventListener('click', () => onPick(id));
    return button;
  });
  container.replaceChildren(...buttons);
  return (layout, selected) => {
    buttons.forEach((button, id) => {
      const placed = layout.some(ball => ball.id === id);
      const name = ballName(id) + (placed ? '，已在台上' : '，待摆放');
      button.setAttribute('aria-label', name);
      button.title = name;
      button.setAttribute('aria-pressed', id === selected);
      button.classList.toggle('placed', placed);
    });
  };
}
