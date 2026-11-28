export class ArcadeAudio {
  constructor(Context, muted) {
    this.Context = Context;
    this.muted = muted;
    this.context = null;
    this.master = null;
    this.resuming = null;
    this.pending = null;
    this.last = new Map();
  }

  unlock() {
    if (this.muted || !this.Context) return;
    if (!this.context) {
      try {
        this.context = new this.Context();
        this.master = this.context.createGain();
        this.master.gain.value = .31;
        this.master.connect(this.context.destination);
      } catch {
        this.context = null;
        this.Context = null;
        return;
      }
    }
    if (this.context.state !== 'running' && !this.resuming) {
      this.resuming = Promise.resolve(this.context.resume()).then(() => {
        const pending = this.pending;
        this.pending = null;
        if (pending && this.context.state === 'running') this.play(...pending);
      }).catch(() => { this.pending = null; }).finally(() => { this.resuming = null; });
    }
  }

  setMuted(value) {
    this.muted = value;
    this.pending = null;
    if (this.master) this.master.gain.setTargetAtTime(value ? 0 : .31, this.context.currentTime, .012);
    if (!value) this.unlock();
  }

  voice(start, { wave, hz, bend = hz, length, loud, cutoff = 3500, filter = 'lowpass', attack = .008 }) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    const tone = this.context.createBiquadFilter();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(hz, start);
    oscillator.frequency.exponentialRampToValueAtTime(bend, start + length);
    tone.type = filter;
    tone.frequency.value = cutoff;
    tone.Q.value = .65;
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.linearRampToValueAtTime(loud, start + Math.min(attack, length / 3));
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(tone);
    tone.connect(envelope);
    envelope.connect(this.master);
    oscillator.onended = () => { oscillator.disconnect(); tone.disconnect(); envelope.disconnect(); };
    oscillator.start(start);
    oscillator.stop(start + length + .01);
  }

  play(sound, quick = false, step = 0) {
    if (this.muted || !this.context) return;
    if (this.context.state !== 'running') {
      if (this.resuming) this.pending = [sound, quick, step];
      return;
    }
    const now = this.context.currentTime;
    if (now - (this.last.get(sound) ?? -1) < (sound === 'step' ? .03 : .055)) return;
    this.last.set(sound, now);
    const speed = quick && ['dice', 'cash', 'card', 'buy', 'build', 'flip', 'jail', 'monopoly', 'bid', 'gavel', 'freeze', 'landmark', 'wheel', 'jackpot', 'season'].includes(sound) ? .37 : 1;
    const note = (at, wave, hz, bend, length, loud, cutoff, filter, attack) => this.voice(now + .012 + at * speed, {
      wave, hz, bend, length: length * speed, loud, cutoff, filter, attack,
    });
    switch (sound) {
      case 'step': {
        const hz = [196, 220, 262, 294, 330, 392, 440, 523, 587, 659, 784, 880][Math.min(step, 11)];
        note(0, 'triangle', hz * 1.24, hz, .042, .085, 1200, 'lowpass', .003);
        note(.006, 'square', hz * 1.7, hz, .018, .02, 950);
        break;
      }
      case 'buy':
        [523, 659, 1047].forEach((hz, i) => note(i * .048, 'triangle', hz, hz, .15, .13, 2600));
        break;
      case 'build':
        [154, 196, 247].forEach((hz, i) => note(i * .06, 'square', hz * 1.6, hz, .07, .10, 930));
        note(.16, 'sine', 784, 880, .19, .14, 2400);
        break;
      case 'flip':
        note(0, 'sawtooth', 550, 2650, .125, .08, 970, 'highpass', .024);
        note(.12, 'triangle', 659, 784, .15, .11, 2550);
        break;
      case 'jail':
        note(0, 'square', 166, 94, .15, .14, 550);
        note(.115, 'triangle', 196, 105, .2, .16, 990);
        break;
      case 'monopoly':
        [392, 494, 587, 784].forEach((hz, i) => note(i * .073, 'triangle', hz, hz, .25, .12, 2600));
        break;
      case 'bid':
        note(0, 'square', 720, 940, .045, .11, 2300);
        note(.047, 'sine', 1190, 1120, .09, .145, 3100);
        break;
      case 'gavel':
        note(0, 'triangle', 255, 108, .13, .26, 1250, 'lowpass', .003);
        note(.009, 'square', 540, 310, .036, .125, 1000);
        break;
      case 'freeze':
        [1560, 1244, 1975, 880].forEach((hz, i) => note(i * .023, 'triangle', hz, hz * .59, .14, .075, 3200));
        break;
      case 'landmark':
        [392, 523, 659, 784, 1047].forEach((hz, i) => note(i * .052, 'triangle', hz, hz, .3, .135, 2800));
        break;
      case 'wheel':
        [0, .047, .101, .164, .238, .323, .421, .534, .664, .817, 1.01].forEach((at, i) => {
          const hz = 1040 - i * 56;
          note(at, 'square', hz, hz * .79, .036, .092, 2150, 'lowpass', .004);
        });
        break;
      case 'jackpot':
        [523, 659, 784, 1047, 1319].forEach((hz, i) => {
          note(i * .074, 'triangle', hz, hz * 1.018, .22, .15, 3600);
          note(i * .074, 'sine', hz * 2, hz * 1.92, .115, .058, 4400);
        });
        break;
      case 'season':
        [196, 294, 392].forEach((hz, i) => {
          note(i * .078, 'sine', hz, hz * .995, .43, .15, 1850);
          note(i * .078, 'triangle', hz * 2.76, hz * 2.71, .2, .067, 2250);
        });
        break;
      case 'ui':
        note(0, 'sine', 660, 495, .057, .09, 2500, 'lowpass', .004);
        break;
      case 'dice':
        [460, 370, 545, 315, 235].forEach((hz, i) => {
          note(i * .115, i % 2 ? 'triangle' : 'square', hz, hz * .54, .05, .14 + i * .015, 1650);
          note(i * .115, 'triangle', hz * .48, 88, .07, .105, 1000);
        });
        break;
      case 'cash':
        [988, 1319, 1568].forEach((hz, i) => {
          note(i * .064, 'sine', hz, hz * .96, .19, .19, 4300);
          note(i * .064, 'sine', hz * 2.03, hz * 1.94, .10, .082, 5000);
        });
        break;
      case 'card':
        note(0, 'sawtooth', 3400, 870, .083, .085, 680, 'highpass', .019);
        note(.035, 'triangle', 1660, 440, .118, .13, 520, 'highpass', .017);
        break;
      case 'spirit':
        [440, 554.37, 659.25, 880].forEach((hz, i) => {
          note(i * .044, 'sine', hz, hz, .43, .105, 3200, 'lowpass', .08);
          note(.07 + i * .044, 'triangle', hz * 2, hz * 2, .24, .029, 3450);
        });
        break;
      case 'bomb':
        note(0, 'sawtooth', 152, 29, .29, .31, 330);
        note(0, 'sine', 98, 34, .44, .32, 240);
        [0, .07, .13].forEach((delay, i) => note(delay, 'triangle', 82 - 10 * i, 35 - 3 * i, .2, .14, 190));
        break;
      case 'bankrupt':
        [147, 98, 73.42].forEach((hz, i) => {
          note(i * .17, 'sine', hz, hz * .985, .67, .2, 980);
          note(i * .17 + .005, 'triangle', hz * 2.76, hz * 2.76, .29, .085, 1500);
        });
        break;
      case 'victory':
        [392, 523.25, 659.25, 784, 1046.5].forEach((hz, i) => {
          const length = i < 4 ? .175 : .55;
          note(.09 + i * .132, 'sawtooth', hz * .98, hz, length, .122, 1750, 'lowpass', .025);
          note(.09 + i * .132, 'triangle', hz / 2, hz / 2, length, .13, 900);
        });
        note(.59, 'triangle', 659.25, 659.25, .49, .094, 1300);
        break;
    }
  }
}
