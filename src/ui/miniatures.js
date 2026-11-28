const miniatureCache = new Map();
const material = {
  stone: ['#e5e3ba', '#94ac88', '#617f78'],
  ivory: ['#fff2c8', '#ffe4a0', '#d89e6c'],
  peach: ['#ffe9bb', '#ffc9a4', '#be8178'],
  gold: ['#ffec8b', '#d69942', '#84593f'],
  glass: ['#f3d993', '#849d98', '#3c5f6c'],
  sea: ['#d2ffec', '#79cfcd', '#35798a'],
  violet: ['#f7d9fa', '#c787ba', '#77466c'],
  night: ['#afa5db', '#6d6d9e', '#3f4568'],
  green: ['#e0ed9f', '#83af69', '#427e66'],
  rust: ['#ffe2a0', '#e48249', '#aa4d3c'],
};

class Miniature {
  constructor(context) { this.ink = context; }

  point(x, y, z = 0) { return [64 + (x - y) * 1.06, 73 + (x + y) * .43 - z]; }

  polygon(points, color, line) {
    const ink = this.ink;
    ink.beginPath();
    points.forEach(([x, y], index) => index ? ink.lineTo(x, y) : ink.moveTo(x, y));
    ink.closePath();
    ink.fillStyle = color;
    ink.fill();
    if (line) {
      ink.strokeStyle = line;
      ink.lineWidth = .85;
      ink.lineJoin = 'round';
      ink.stroke();
    }
  }

  surface(points, color, edge) {
    this.polygon(points.map((point) => this.point(...point)), color, edge);
  }

  prism(x, y, z, width, depth, height, color) {
    const left = x - width / 2, right = x + width / 2;
    const back = y - depth / 2, front = y + depth / 2, top = z + height;
    const p = (a, b, c) => [a, b, c];
    this.surface([p(left, front, z), p(right, front, z), p(right, front, top), p(left, front, top)], color[1], '#2b3d4933');
    this.surface([p(right, back, z), p(right, front, z), p(right, front, top), p(right, back, top)], color[2], '#2b3d4933');
    this.surface([p(left, back, top), p(right, back, top), p(right, front, top), p(left, front, top)], color[0], '#fff7c66f');
  }

  shade(x, y, width, depth, color) {
    const [cx, cy] = this.point(x, y);
    this.ink.beginPath();
    this.ink.ellipse(cx, cy + 4, width, depth, 0, 0, Math.PI * 2);
    this.ink.fillStyle = color;
    this.ink.fill();
  }

  windows(x, y, z, width, depth, height, rows, columns, tint = '#fff2bd') {
    const front = y + depth / 2 + .02;
    const side = x + width / 2 + .02;
    const cell = width / (columns + 1);
    for (let row = 0; row < rows; row += 1) {
      const lower = z + (height / (rows + 1)) * (row + .55);
      const upper = lower + Math.max(2, height / (rows + 2) * .47);
      for (let col = 1; col <= columns; col += 1) {
        const a = x - width / 2 + cell * (col - .29), b = a + cell * .54;
        this.surface([[a, front, lower], [b, front, lower], [b, front, upper], [a, front, upper]], (col + row) % 3 ? tint : '#abcbd3');
      }
      const a = y - depth * .34, b = y + depth * .16;
      this.surface([[side, a, lower], [side, b, lower], [side, b, upper], [side, a, upper]], '#f6dfaaa0');
    }
  }

  tree(x, y, height = 12) {
    this.prism(x, y, 3, 2.4, 2.4, height - 4, material.gold);
    const [cx, cy] = this.point(x, y, height + 1);
    const light = this.ink.createLinearGradient(cx - 5, cy - 6, cx + 4, cy + 3);
    light.addColorStop(0, '#eaf2a1');
    light.addColorStop(.43, '#78b773');
    light.addColorStop(1, '#377b5f');
    this.ink.beginPath();
    this.ink.ellipse(cx, cy, height * .38, height * .57, .19, 0, Math.PI * 2);
    this.ink.fillStyle = light;
    this.ink.fill();
  }

  house(x, y, width, depth, height, walls, roof) {
    this.prism(x, y, 4, width, depth, height, walls);
    this.windows(x, y, 4, width, depth, height, 1, 2, '#547883');
    const ridge = 4 + height + width * .38, edge = height + 3;
    const a = x - width / 2 - 2, b = x + width / 2 + 2;
    const c = y - depth / 2 - 2, d = y + depth / 2 + 2;
    this.surface([[a, c, edge], [x, c, ridge], [x, d, ridge], [a, d, edge]], roof[0], '#fff3c56b');
    this.surface([[x, c, ridge], [b, c, edge], [b, d, edge], [x, d, ridge]], roof[1], '#fff3c586');
    this.surface([[a, d, edge], [b, d, edge], [x, d, ridge]], roof[2], '#3c45635b');
    for (let stripe = 1; stripe < 5; stripe += 1) {
      const t = stripe / 5, start = c + (d - c) * t;
      this.surface([[x, start, ridge], [b, start, edge], [b, start + .48, edge], [x, start + .48, ridge]], '#683b433c');
    }
  }

  tower(x, y, width, depth, height, color, floors) {
    this.prism(x, y, 5, width + 4, depth + 4, 5, material.stone);
    this.prism(x, y, 10, width, depth, height, color);
    this.windows(x, y, 10, width, depth, height, floors, 3);
    this.prism(x, y, height + 10, width + 2, depth + 2, 3, material.gold);
  }

  build(id) {
    this.shade(0, 0, 49, 18, '#102a3659');
    this.prism(0, 0, 0, 51, 42, 3.5, material.stone);
    this.prism(0, 0, 3.5, 47, 38, 1, id === 'start' ? material.sea : material.green);
    if (id === 'empty') {
      this.prism(-3, -2, 4.5, 23, 18, .8, material.ivory);
      this.tree(-14, 9, 12);
      this.tree(12, -10, 10);
      this.prism(10, 9, 4.5, 4, 4, 1, material.gold);
    } else if (id === 'cottage') {
      this.house(-2, -2, 25, 22, 19, material.ivory, material.rust);
      this.tree(-15, 11, 11);
      this.prism(13, 10, 4.5, 7, 11, 1, material.ivory);
    } else if (id === 'villa') {
      this.house(-10, -7, 22, 21, 26, material.ivory, material.night);
      this.house(11, 6, 17, 17, 20, material.peach, material.rust);
      this.tree(-12, 14, 10);
    } else if (id === 'tower') {
      this.tower(-2, -2, 27, 24, 46, material.glass, 6);
      this.prism(-4, -3, 59, 12, 12, 5, material.gold);
      this.prism(-4, -3, 64, 2, 2, 5, material.gold);
      this.tree(-13, 14, 11);
    } else if (id === 'mall') {
      this.prism(-1, -3, 4, 36, 27, 24, material.night);
      this.prism(-1, -4, 28, 32, 24, 8, material.violet);
      this.windows(-1, -3, 4, 36, 27, 24, 3, 4, '#ffd4b8');
      this.prism(-1, 11, 16, 36, 2.8, 4, ['#ffdcf2', '#e876b0', '#b2478b']);
      this.prism(0, 13, 4, 21, 7, 7, material.sea);
      this.prism(4, -6, 36, 12, 11, 4, material.violet);
    } else if (id === 'resort') {
      this.tower(-11, -7, 17, 16, 41, material.sea, 5);
      this.tower(12, 6, 15, 15, 33, material.sea, 4);
      this.prism(0, 0, 15, 12, 8, 5, material.gold);
      this.prism(-10, 13, 4, 10, 9, 1.2, ['#c1ffe5', '#49a0ae', '#4c93a5']);
      this.tree(9, 14, 10);
    } else if (id === 'guild') {
      this.prism(0, 1, 5, 39, 26, 7, material.gold);
      this.prism(0, -1, 12, 32, 24, 18, material.ivory);
      this.windows(0, -1, 12, 32, 24, 18, 2, 3, '#9b714e');
      this.prism(0, -1, 30, 36, 27, 4, material.gold);
      this.prism(0, -3, 34, 21, 17, 7, material.rust);
      this.prism(0, -3, 41, 14, 12, 7, material.gold);
      this.prism(0, -3, 48, 4, 4, 8, material.gold);
      [-11, 0, 11].forEach((x) => this.prism(x, 12, 7, 3, 4, 20, material.ivory));
    } else this.special(id);
  }

  special(id) {
    if (id === 'start') {
      this.prism(0, 2, 4.5, 39, 10, 4, material.gold);
      this.prism(-16, 2, 8.5, 4, 4, 22, material.ivory);
      this.prism(14, 2, 8.5, 4, 4, 22, material.ivory);
      this.prism(-1, 2, 30.5, 37, 6, 5, material.rust);
      this.prism(0, -11, 5, 23, 8, 3, material.ivory);
      this.prism(2, -11, 8, 9, 6, 4, material.sea);
    } else if (id === 'vacation') {
      this.prism(-5, 0, 4.5, 35, 28, 1, material.ivory);
      this.tree(-8, -4, 22);
      this.prism(14, 8, 4.5, 2, 2, 19, material.gold);
      this.prism(14, 8, 23.5, 17, 16, 3.2, material.rust);
    } else if (id === 'chance') {
      this.prism(0, -1, 4.5, 31, 25, 18, material.violet);
      this.prism(0, -1, 22.5, 33, 26, 6, material.night);
      this.prism(0, -1, 23, 6, 27, 6, material.gold);
      this.prism(0, 12, 12, 6, 3, 9, material.gold);
    } else if (id === 'shop') {
      this.house(-1, 0, 29, 21, 15, material.peach, material.night);
      this.prism(0, 13, 13, 31, 9, 2, material.rust);
      [-10, 0, 10].forEach((x) => this.prism(x, 13, 15, 4, 9, .8, material.ivory));
    } else if (id === 'airport') {
      this.prism(0, 0, 4.5, 43, 19, 2, material.night);
      [-13, -3, 7].forEach((x) => this.prism(x, 0, 6.5, 5, 2, .7, material.ivory));
      this.surface([[-17,0,12],[-3,-3,12],[3,-19,12],[9,-19,12],[8,-3,12],
        [20,0,12],[8,3,12],[4,18,12],[-2,17,12],[-2,3,12],[-17,2,12]], '#f9e6b9', '#779189');
      this.prism(5, 0, 11, 22, 4, 4, material.sea);
      this.prism(-10, 0, 11, 7, 3, 6, material.rust);
    } else if (id === 'hub') {
      this.prism(0, 1, 4.5, 44, 15, 4, material.night);
      this.prism(-3, 1, 8.5, 32, 11, 9, material.sea);
      this.prism(13, 1, 8.5, 7, 9, 7, material.rust);
      this.windows(-3, 1, 9, 32, 11, 9, 1, 4, '#425571');
    } else {
      const walls = id === 'arrest' ? material.rust : id === 'jail' ? material.night : material.gold;
      this.prism(0, 0, 4.5, 31, 23, 15, walls);
      this.prism(0, 0, 19.5, 33, 24, 4, material.ivory);
      this.prism(0, 0, 23.5, 17, 12, 5, walls);
      this.windows(0, 0, 4.5, 31, 23, 15, 2, 3);
    }
  }

  item(id) {
    if (id === 'barrier') {
      this.prism(-13, 4, 8, 7, 15, 7, material.night);
      this.prism(13, 4, 8, 7, 15, 7, material.night);
      this.prism(0, 0, 14, 38, 7, 22, material.rust);
      [-10, 0, 10].forEach((x) => {
        this.surface([[x - 3, 3.56, 16], [x + 2, 3.56, 16], [x + 8, 3.56, 34], [x + 3, 3.56, 34]], '#fff1b0');
      });
      return;
    }
    this.shade(0, 0, 24, 10, '#2d334f74');
    const [x, y] = this.point(0, 1, 24);
    const bulb = this.ink.createRadialGradient(x - 7, y - 9, 2, x, y, 21);
    bulb.addColorStop(0, '#b3bad1');
    bulb.addColorStop(.35, '#56546e');
    bulb.addColorStop(1, '#232433');
    this.ink.beginPath();
    this.ink.arc(x, y, 21, 0, Math.PI * 2);
    this.ink.fillStyle = bulb;
    this.ink.fill();
    this.prism(1, -1, 42, 9, 7, 6, material.gold);
    this.ink.beginPath();
    this.ink.moveTo(x + 3, y - 26);
    this.ink.quadraticCurveTo(x + 6, y - 39, x + 20, y - 33);
    this.ink.strokeStyle = '#f4af66';
    this.ink.lineWidth = 3;
    this.ink.stroke();
    this.polygon([[x + 20, y - 42], [x + 24, y - 34], [x + 29, y - 32], [x + 22, y - 28], [x + 18, y - 23], [x + 16, y - 32], [x + 10, y - 34], [x + 18, y - 35]], '#ffe38d');
  }
}

function miniatureSource(id) {
  if (miniatureCache.has(id)) return miniatureCache.get(id);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 196;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.scale(2, 2);
  const model = new Miniature(context);
  if (id === 'barrier' || id === 'bomb') model.item(id);
  else model.build(id);
  const source = canvas.toDataURL('image/png');
  miniatureCache.set(id, source);
  return source;
}

export const houseModels = ['empty', 'cottage', 'villa', 'tower'];
export function miniatureImage(id) {
  const src = miniatureSource(id);
  return `<img class="miniature-art" alt="" draggable="false"${src ? ` src="${src}"` : ''}>`;
}
