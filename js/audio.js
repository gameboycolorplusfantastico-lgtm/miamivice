// Áudio 100% sintetizado (WebAudio) — sem arquivos de som. Tiro, impacto, motor e derrapagem.
export class Sound {
  constructor() { this.ctx = null; this.vol = 0.7; this.eng = null; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = this.vol; this.master.connect(c.destination);
    const len = c.sampleRate * 2; const buf = c.createBuffer(1, len, c.sampleRate); const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noise = buf;
    // Motor
    const o1 = c.createOscillator(), o2 = c.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square';
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
    const g = c.createGain(); g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(this.master); o1.start(); o2.start();
    this.eng = { o1, o2, f, g };
    // Pneu
    const ns = c.createBufferSource(); ns.buffer = buf; ns.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 3;
    const sg = c.createGain(); sg.gain.value = 0; ns.connect(bp); bp.connect(sg); sg.connect(this.master); ns.start();
    this.skid = sg;
  }
  setVolume(v) { this.vol = v; if (this.master) this.master.gain.value = v; }
  _burst({ dur = 0.15, freq = 1200, q = 0.7, gain = 0.5, type = 'lowpass', sweep = 0, delay = 0 }) {
    const c = this.ctx; if (!c) return; const t0 = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * sweep), t0 + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }
  _tone(freq, dur, gain, type = 'sine', slide = 0.5, delay = 0) {
    const c = this.ctx; if (!c) return; const t0 = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    const g = c.createGain(); g.gain.setValueAtTime(gain, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.master); o.start(t0); o.stop(t0 + dur + 0.02);
  }
  gun(kind) {
    switch (kind) {
      case 'pistol': this._burst({ dur: 0.18, freq: 3500, gain: 0.7, sweep: 0.2 }); this._tone(180, 0.12, 0.5, 'triangle', 0.4); break;
      case 'uzi': this._burst({ dur: 0.10, freq: 4500, gain: 0.55, sweep: 0.25 }); this._tone(240, 0.07, 0.35, 'triangle', 0.5); break;
      case 'ak': this._burst({ dur: 0.16, freq: 3000, gain: 0.8, sweep: 0.15 }); this._tone(130, 0.14, 0.6, 'triangle', 0.4); break;
      case 'shotgun': this._burst({ dur: 0.38, freq: 2500, gain: 1.0, sweep: 0.1 }); this._tone(90, 0.3, 0.8, 'triangle', 0.35); break;
    }
  }
  click() { this._burst({ dur: 0.04, freq: 5000, type: 'highpass', gain: 0.3 }); }
  reload() { this.click(); this._burst({ dur: 0.05, freq: 3000, type: 'highpass', gain: 0.3, delay: 0.5 }); this._burst({ dur: 0.06, freq: 2500, type: 'highpass', gain: 0.35, delay: 1.0 }); }
  punch() { this._burst({ dur: 0.1, freq: 500, gain: 0.7, sweep: 0.3 }); this._tone(110, 0.1, 0.5, 'sine', 0.5); }
  swing() { this._burst({ dur: 0.18, freq: 900, type: 'bandpass', gain: 0.25, sweep: 3 }); }
  impact(p = 1) { this._burst({ dur: 0.25, freq: 400, gain: Math.min(1, 0.3 + p * 0.1), sweep: 0.2 }); this._tone(70, 0.25, Math.min(0.9, 0.2 + p * 0.08), 'sine', 0.4); }
  bullet() { this._burst({ dur: 0.05, freq: 6000, type: 'highpass', gain: 0.15 }); }
  engine(on, rpm, load, skid) {
    if (!this.eng) return; const t = this.ctx.currentTime; const e = this.eng;
    const f = Math.max(20, rpm / 60 * 2);
    e.o1.frequency.setTargetAtTime(f, t, 0.04); e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.04);
    e.f.frequency.setTargetAtTime(350 + rpm * 0.35 + load * 500, t, 0.05);
    e.g.gain.setTargetAtTime(on ? 0.07 + load * 0.08 : 0, t, 0.08);
    this.skid.gain.setTargetAtTime(on ? Math.min(0.22, skid * 0.22) : 0, t, 0.05);
  }
}
