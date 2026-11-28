export class BoardScenery {
  constructor(canvas) {
    this.canvas = canvas;
    this.ink = canvas.getContext('2d', { alpha: true });
    this.map = 'tidebay';
    this.season = 'calm';
    this.running = false;
    this.frame = 0;
    this.last = 0;
    if (!this.ink) return;
    this.tick = (now) => {
      if (!this.running) return;
      if (this.width && now - this.last >= (this.width < 360 ? 45 : 32)) {
        this.draw(now / 1000);
        this.last = now;
      }
      this.frame = requestAnimationFrame(this.tick);
    };
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  sync(map, season, running) {
    if (!this.ink || (this.map === map && this.season === season && this.running === running && this.width)) return;
    this.map = map;
    this.season = season;
    this.running = running;
    this.canvas.dataset.map = map;
    this.canvas.dataset.season = season;
    this.canvas.dataset.running = running;
    cancelAnimationFrame(this.frame);
    this.resize();
    this.frame = running ? requestAnimationFrame(this.tick) : 0;
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const scale = Math.min(devicePixelRatio || 1, 1.6);
    this.width = clientWidth;
    this.height = clientHeight;
    const w = Math.round(clientWidth * scale), h = Math.round(clientHeight * scale);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ink.setTransform(w / clientWidth, 0, 0, h / clientHeight, 0, 0);
    this.draw(this.running ? performance.now() / 1000 : 3);
  }

  ribbon(time, line, color) {
    const { ink, width, height } = this;
    const x = ((time * 14 + line * width * .34) % (width * 1.78)) - width * .39;
    const y = height * (.21 + line * .205) + Math.sin(time * .42 + line) * height * .04;
    const stretch = width * .53;
    const fade = ink.createLinearGradient(x, 0, x + stretch, 0);
    fade.addColorStop(0, '#fff0');
    fade.addColorStop(.51, color);
    fade.addColorStop(1, '#fff0');
    ink.fillStyle = fade;
    ink.beginPath();
    ink.ellipse(x + stretch / 2, y, stretch / 2, height * .073, -.17, 0, Math.PI * 2);
    ink.fill();
  }

  water(time) {
    const { ink, width, height } = this;
    ink.lineCap = 'round';
    for (let i = 0; i < 18; i += 1) {
      const x = width * (((i * .197 + time * .018) % .94) + .02);
      const y = height * (.57 + ((i * .317) % .39)) + Math.sin(time + i) * height * .008;
      const opacity = .18 + (Math.sin(i * 1.27 + time * 1.4) + 1) * .16;
      ink.strokeStyle = `rgba(220,255,231,${opacity})`;
      ink.lineWidth = i % 4 === 0 ? 1.65 : 1.05;
      ink.beginPath();
      ink.moveTo(x, y);
      ink.quadraticCurveTo(x + width * .029, y - 3, x + width * (.055 + (i % 3) * .021), y - 1);
      ink.stroke();
    }
    const boatX = ((time * 7) % (width + 52)) - 25;
    const boatY = height * .76 + Math.sin(time * .78) * 5;
    const size = Math.max(5, width * .028);
    ink.strokeStyle = '#d6fff2c0';
    ink.lineWidth = 1.4;
    ink.beginPath();
    ink.moveTo(boatX - size * 2.1, boatY + 3);
    ink.quadraticCurveTo(boatX - size, boatY + 4, boatX, boatY);
    ink.stroke();
    ink.fillStyle = '#203f55a8';
    ink.beginPath();
    ink.ellipse(boatX + size * .2, boatY + 2, size * .96, 3.5, 0, 0, Math.PI * 2);
    ink.fill();
    ink.fillStyle = '#fff4cd';
    ink.beginPath();
    ink.moveTo(boatX - size, boatY - 1);
    ink.lineTo(boatX + size, boatY - 1);
    ink.lineTo(boatX + size * .47, boatY + 4);
    ink.lineTo(boatX - size * .72, boatY + 3);
    ink.fill();
    ink.fillStyle = '#f2a15e';
    ink.fillRect(boatX - size * .53, boatY - size * .39, size * .85, size * .38);
    for (let bird = 0; bird < 3; bird += 1) {
      const x = ((time * 17 + bird * 24) % (width + 55)) - 23;
      const y = height * .27 + bird * 7 + Math.sin(time * 1.06 + bird) * 6;
      const wing = 3 + Math.sin(time * 3.8 + bird) * 2;
      ink.strokeStyle = '#fff7d8d0';
      ink.lineWidth = 1.35;
      ink.beginPath();
      ink.moveTo(x - 6, y - wing);
      ink.quadraticCurveTo(x - 3, y - wing, x, y);
      ink.quadraticCurveTo(x + 3, y - wing, x + 6, y - wing);
      ink.stroke();
    }
  }

  points(time, count, palette, lift) {
    const { ink, width, height } = this;
    for (let i = 0; i < count; i += 1) {
      const x = width * ((i * .38197 + time * lift * .27) % 1);
      const y = height * ((i * .61803 + time * lift) % 1);
      const pulse = .21 + .66 * ((Math.sin(time * 1.8 + i * .9) + 1) / 2);
      const size = i % 4 === 0 ? 3.5 : 1.7;
      ink.save();
      ink.translate(x, y);
      ink.rotate(i * .48 + time * (i % 2 ? .8 : -.28));
      ink.globalAlpha = pulse;
      ink.fillStyle = palette[i % palette.length];
      ink.fillRect(-size / 2, -size, size, size * 1.6);
      ink.restore();
    }
  }

  draw(time) {
    const { ink, width, height, season } = this;
    ink.clearRect(0, 0, width, height);
    if (this.map === 'tidebay') {
      this.water(time);
      this.ribbon(time, 0, '#ddfff04d');
    } else {
      this.ribbon(time, 0, '#fff1c979');
      this.ribbon(time * .68, 2, '#ffe3c55d');
      this.points(time, 15, ['#fff3b2', '#ffe0a26d'], .015);
    }
    if (season === 'boom') this.points(time * .7, 18, ['#fff195', '#ffdf90a0', '#f8ffc489'], .021);
    else if (season === 'festival') this.points(time * 1.28, 30, ['#ffe777', '#ffe9aa', '#f49e84', '#fff4c6'], .071);
    else if (season === 'tight') {
      this.ribbon(time * .97, 1, '#d9e5ff90');
      this.ribbon(time * .7, 3, '#d6e7ff71');
    } else if (season === 'gale') {
      ink.strokeStyle = '#dcf5ffba';
      ink.lineWidth = 1.15;
      ink.beginPath();
      for (let i = 0; i < 24; i += 1) {
        const x = width * ((i * .317 + time * .15) % 1);
        const y = height * ((i * .717 + time * .86) % 1);
        ink.moveTo(x, y);
        ink.lineTo(x - 6, y + 12 + i % 5);
      }
      ink.stroke();
    }
  }
}
