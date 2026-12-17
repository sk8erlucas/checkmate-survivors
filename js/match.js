/* =========================================================================
 * Checkmate Survivors - match.js
 * One chess match: board rendering (canvas), input, clocks, objectives,
 * potions (rewind / hint / threats / hourglass / time thief / freeze) and
 * the opponent's turn (hand-written AI + enemy time-stealing items).
 * ====================================================================== */
(function (root) {
'use strict';
const C = root.Chess, AI = root.AI, SP = root.Sprites, D = root.Data, UI = root.UI;
const T = (k, v) => root.I18N.t(k, v), h = UI.h;
const SQ = 64;
const COL = {
  light: '#8a7a9e', dark: '#4d3f63',
  last: [232, 184, 74], lastFoe: [122, 192, 240], sel: 'rgba(255,255,255,0.38)',
  threatMine: 'rgba(224,82,79,0.50)', threatTheirs: 'rgba(111,207,122,0.45)',
};
function fmt(ms) {
  ms = Math.max(0, ms);
  if (ms < 10000) return (ms / 1000).toFixed(1);
  const s = Math.ceil(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// ---------------------------------------------------------------- opponent avatar
// Animated portrait beside the board: idle motion by playing style, blinks,
// reacts to captures/checks, speaks, and shows the enemy material as HP.
const PVAL = [0, 1, 3, 3, 5, 9, 0];
const PNAME = [null, 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
const IDLE = { rookie: 'fidget', greedy: 'sway', defensive: 'breathe', aggressive: 'bounce', positional: 'bob', balanced: 'bob' };
const restartAnim = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
function banishPawn(pos, sq) {
  pos.board[sq] = 0; pos.halfmove = 0; pos._computeHash(); pos.keys = [pos.key()];
}

function line(id, kind) { const opts = T('say.' + id + '.' + kind).split('|'); return opts[Math.floor(Math.random() * opts.length)]; }

class Avatar {
  constructor(enemy, color) {
    this.id = enemy.id; this.mood = 'idle'; this.shown = null; this.timers = new Set(); this.lastSay = 0;
    this.img = h('img', { class: 'portrait', alt: '' });
    this.wrap = h('div', { class: 'pwrap' }, this.img);
    this.fx = h('div', { class: 'avatar-fx' });
    this.bubble = h('div', { class: 'bubble hidden' });
    this.dots = h('div', { class: 'tdots' }, h('span'), h('span'), h('span'));
    this.stage = h('div', { class: 'avatar-stage idle-' + (enemy.tier === 'boss' ? 'float boss' : IDLE[enemy.style] || 'bob'), style: { '--tc': color } },
      this.wrap, this.dots, this.fx, this.bubble);
    this.hpFill = h('div', { class: 'hp-fill' }); this.hpGhost = h('div', { class: 'hp-ghost' }); this.hpText = h('span', { class: 'hp-text' });
    this.el = h('div', { class: 'avatar' }, this.stage, h('div', { class: 'hpbar', title: T('match.hpTip') }, this.hpGhost, this.hpFill, this.hpText));
    this.show('idle');
    this.blink();
  }
  later(fn, ms) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); return t; }
  destroy() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); this.dead = true; }
  show(e) { if (e !== this.shown) { this.shown = e; this.img.src = root.Portraits.url(this.id, e); } }
  rest() { this.show(this.mood); }
  flash(e, ms) { this.show(e); clearTimeout(this.flashT); this.flashT = this.later(() => { this.flashT = null; this.rest(); }, ms); }
  blink() {
    if (this.dead) return;
    this.later(() => {
      if (!this.flashT && this.shown === 'idle') { this.show('blink'); this.later(() => { if (this.shown === 'blink') this.rest(); }, 140); }
      this.blink();
    }, 1800 + Math.random() * 3200);
  }
  setThinking(on) {
    if (this.mood === 'ko' || this.mood === 'happy') return;
    this.mood = on ? 'think' : 'idle';
    this.stage.classList.toggle('thinking', on);
    if (!this.flashT) this.rest();
  }
  setHP(cur, max) {
    this.el.classList.toggle('no-hp', !max);
    if (!max) return;
    const pct = Math.max(0, Math.min(100, 100 * cur / max)) + '%';
    this.hpFill.style.width = pct; this.hpGhost.style.width = pct;
    this.hpFill.className = 'hp-fill ' + (cur / max > 0.6 ? 'hi' : cur / max > 0.3 ? 'mid' : 'lo');
    this.hpText.textContent = cur + ' / ' + max;
  }
  say(text, ms) {
    if (!text) return;
    this.lastSay = performance.now();
    this.bubble.textContent = text; this.bubble.classList.remove('hidden'); restartAnim(this.bubble, 'pop');
    clearTimeout(this.sayT); this.sayT = this.later(() => this.bubble.classList.add('hidden'), ms || 2600);
  }
  chatty(kind, p) { if (Math.random() < p && performance.now() - this.lastSay > 1500) this.say(line(this.id, kind)); }
  hurt(dmg, pieceSrc) {
    this.flash('hurt', 750); restartAnim(this.wrap, dmg >= 5 ? 'hit-big' : 'hit');
    const n = h('div', { class: 'dmg' + (dmg >= 5 ? ' big' : ''), style: { left: (38 + Math.random() * 24) + '%' } }, pieceSrc ? h('img', { src: pieceSrc }) : null, '-' + dmg);
    this.fx.appendChild(n); this.later(() => n.remove(), 1100);
    this.chatty('hurt', dmg >= 5 ? 0.9 : 0.4);
  }
  shock() { this.flash('hurt', 450); restartAnim(this.wrap, 'flinch'); }
  taunt(talk) { this.flash('happy', 900); restartAnim(this.wrap, 'hop'); if (talk) this.chatty('taunt', 0.45); }
  end(enemyWon, draw) {
    this.stage.classList.remove('thinking'); clearTimeout(this.flashT); this.flashT = null;
    if (draw) { this.mood = 'think'; this.rest(); return; }
    this.mood = enemyWon ? 'happy' : 'ko'; this.rest();
    this.wrap.classList.add(enemyWon ? 'gloat' : 'ko');
    this.say(line(this.id, enemyWon ? 'win' : 'lose'), 4000);
  }
}

class Match {
  /* cfg: { fen, playerColor, enemy:{id,style,tier,thief,hourglass}, objective:{type,n},
            time:{playerMs,enemyMs,playerInc,enemyInc}, items:[ids], relics:[ids],
            note, onEnd(result, match) } */
  constructor(cfg) {
    this.cfg = cfg;
    this.pos = C.Position.fromFEN(cfg.fen);
    this.pc = cfg.playerColor; this.ec = 1 - cfg.playerColor;
    this.enemy = Object.assign({}, cfg.enemy);
    this.tier = D.DIFFS[this.enemy.tier] || D.DIFFS.normal;
    this.obj = cfg.objective;
    this.clock = [0, 0]; this.clock[this.pc] = cfg.time.playerMs; this.clock[this.ec] = cfg.time.enemyMs;
    this.inc = [0, 0]; this.inc[this.pc] = cfg.time.playerInc; this.inc[this.ec] = cfg.time.enemyInc;
    this.items = cfg.items.slice();
    this.relics = cfg.relics || [];
    this.freeHints = this.relics.includes('eye') ? 1 : 0;
    this.log = []; this.playerMoves = 0; this.enemyMoves = 0;
    this.selected = -1; this.targets = null; this.lastMove = null; this.hintMove = null; this.threatSqs = null;
    this.started = false; this.over = false; this.thinking = false; this.paused = false; this.frozen = false; this.destroyed = false;
    this.anim = null; this.anim2 = null; this.fx = []; this.fall = null; this.flip = (this.pc === C.BLACK);
    this.faction = UI.classic ? null : SP.FACTIONS[this.enemy.id] ? this.enemy.id : 'rival';   // option: classic crimson pieces
    this.trait = D.ENEMIES.some(e => e.id === this.enemy.id) ? this.enemy.id : null;   // see TRAITS in docs
    this.hexed = null; this.petrified = false; this.howled = false; this.phase2 = false;
    this.threatMove = null; this.banish = null; this.midas = false; this.stolen = [];   // stolen: potions lost for the whole run
    // veteran pieces: who stands on each of your squares (moves with them, cleared when captured)
    this.ids = cfg.ids ? cfg.ids.slice() : null; this.idHist = [];
    this.legalMoves = this.pos.legal();
    this.result = null;
  }

  // ---------------------------------------------------------------- mount
  mount(parent) {
    const e = this.el = {};
    const en = this.enemy;
    e.canvas = h('canvas', { width: 512, height: 512, class: 'board' });
    this.ctx = e.canvas.getContext('2d');
    if (this.ctx) this.ctx.imageSmoothingEnabled = false;
    e.canvas.addEventListener('click', ev => this.onClick(ev));
    e.canvas.addEventListener('mousemove', ev => { const sq = this.sqAt(ev), v = sq >= 0 && !this.reviewPos && this.ids && this.ids[sq]; e.canvas.title = v ? v.label : ''; });
    e.enemyClock = h('div', { class: 'clock' }); e.playerClock = h('div', { class: 'clock' });
    e.capTop = h('div', { class: 'captured' }); e.capBottom = h('div', { class: 'captured' });
    e.think = h('span', { class: 'think' });
    e.objText = h('div', { class: 'objective' }); e.objProg = h('div', { class: 'muted' });
    e.log = h('div', { class: 'movelog' });
    e.status = h('div', { class: 'status' });
    e.items = h('div', { class: 'items' });
    e.overlay = h('div', { class: 'match-overlay hidden' });

    this.avatar = new Avatar(en, this.tier.color);
    this.hpMax = this.material(this.ec);
    const left = h('div', { class: 'col left' },
      h('div', { class: 'panel enemy-panel' }, this.avatar.el,
        h('div', { class: 'enemy-name' }, T('enemy.' + en.id + '.name')),
        h('div', { class: 'muted' }, T('style.' + en.style), ' · ', h('span', { style: { color: this.tier.color } }, T('diff.' + en.tier))),
        en.thief ? h('div', { class: 'muted small' }, T('match.canSteal')) : null,
        this.trait ? h('div', { class: 'trait small', title: T('trait.' + this.trait + '.desc') }, '\u2605 ' + T('trait.' + this.trait + '.name')) : null),
      h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, T('match.objective')), e.objText, e.objProg),
      h('div', { class: 'panel grow' }, h('div', { class: 'panel-title' }, T('match.moves')), e.log));
    const center = h('div', { class: 'col center' },
      h('div', { class: 'bar' }, h('div', { class: 'bar-name' }, T('enemy.' + en.id + '.name'), e.think), e.capTop, e.enemyClock),
      e.boardwrap = h('div', { class: 'boardwrap' }, e.canvas, e.overlay),
      h('div', { class: 'bar' }, h('div', { class: 'bar-name' }, T('match.you')), e.capBottom, e.playerClock));
    const relicBox = h('div', { class: 'relics' });
    for (const id of this.relics) relicBox.appendChild(h('img', { class: 'relic', src: SP.iconURL(D.RELICS[id].shape, D.RELICS[id].color), title: T('relic.' + id + '.name') + ': ' + T('relic.' + id + '.desc') }));
    const right = e.right = h('div', { class: 'col right' },
      h('div', { class: 'panel' }, e.status),
      h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, T('match.potions')), e.items),
      this.relics.length ? h('div', { class: 'panel' }, h('div', { class: 'panel-title' }, T('match.relics')), relicBox) : null,
      h('div', { class: 'panel row' },
        h('button', { class: 'btn small danger', onclick: () => this.resign() }, T('match.resign')),
        h('button', { class: 'btn small', onclick: () => { UI.muted = !UI.muted; UI.sfx('click'); } }, T('match.mute'))));
    e.root = h('div', { class: 'match' }, left, center, right);
    parent.appendChild(e.root);

    this.updateHud();
    this.showIntro();
    this.interval = setInterval(() => this.tick(), 100);
    this.drawLoop();
  }

  showIntro() {
    const o = this.obj;
    this.setOverlay(h('div', { class: 'overlay-card' },
      h('img', { class: 'intro-portrait', src: root.Portraits.url(this.enemy.id, 'idle'), alt: '' }),
      h('h2', null, T('enemy.' + this.enemy.id + '.name')),
      h('div', { class: 'muted' }, T('enemy.' + this.enemy.id + '.desc')),
      h('div', { class: 'intro-obj' }, h('div', { class: 'intro-label' }, T('match.objective')), h('div', { class: 'intro-goal' }, T('obj.' + o.type, { n: o.n }))),
      h('p', { class: 'intro-time' }, T('match.time') + ': ', h('b', null, fmt(this.clock[this.pc]) + (this.inc[this.pc] ? ' +' + this.inc[this.pc] / 1000 + 's' : ''))),
      this.trait ? h('p', { class: 'intro-trait' }, '\u2605 ', h('b', null, T('trait.' + this.trait + '.name')), ': ' + T('trait.' + this.trait + '.desc')) : null,
      this.cfg.note ? h('p', { class: 'note' }, this.cfg.note) : null,
      h('button', { class: 'btn primary', onclick: () => this.begin() }, T('match.begin'))));
  }
  setOverlay(el) { this.el.overlay.innerHTML = ''; this.el.overlay.appendChild(el); this.el.overlay.classList.remove('hidden'); this.el.overlay.classList.remove('review'); }
  hideOverlay() { this.el.overlay.classList.add('hidden'); this.el.overlay.innerHTML = ''; }

  begin() {
    if (this.started) return;
    UI.sfx('click');
    this.started = true; this.last = performance.now(); this.hideOverlay();
    if (this.cfg.onBegin) this.cfg.onBegin();
    this.avatar.say(line(this.enemy.id, 'intro'), 3200);
    UI.music(this.cfg.music || (this.enemy.tier === 'boss' ? 'boss' : 'battle'));
    if (this.trait === 'mummy') { this.clock[this.ec] += 20000; UI.toast(T('toast.trait.mummy'), 'bad'); }
    if (this.trait === 'golem') { this.clock[this.ec] += 30000; this.inc[this.ec] = 0; UI.toast(T('toast.trait.golem'), 'bad'); }
    if (this.trait === 'kraken') { this.inc[this.ec] += 2000; UI.toast(T('toast.trait.kraken'), 'bad'); }
    if (this.trait === 'witch' && this.items.length) {
      this.hexed = this.items[Math.floor(Math.random() * this.items.length)];
      UI.toast(T('toast.trait.witch', { p: T('item.' + this.hexed + '.name') }), 'bad'); UI.sfx('hex'); this.avatar.taunt(false);
    }
    this.updateHud();
    if (this.relics.includes('lantern')) this.markThreats();
    if (this.pos.turn === this.ec) this.scheduleAI();
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.interval);
    if (this.avatar) this.avatar.destroy();
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.el && this.el.root) this.el.root.remove();
  }

  // ---------------------------------------------------------------- clocks
  tick() {
    if (this.destroyed) return;
    const now = performance.now();
    const dt = now - (this.last || now);
    this.last = now;
    if (!this.started || this.over || this.paused) return;
    const side = this.pos.turn;
    const ghostly = side === this.ec && this.trait === 'ghost' && this.enemyMoves < 3;
    if (!(side === this.ec && this.frozen) && !ghostly) this.clock[side] -= dt * (side === this.pc && this.petrified ? 2 : 1);
    if (this.clock[side] <= 0) {
      this.clock[side] = 0;
      if (side === this.pc) this.finish(this.pos.hasMatingMaterial(this.ec) ? { win: false, reason: 'timeout' } : { win: false, reason: 'draw', draw: true });
      else this.finish(this.pos.hasMatingMaterial(this.pc) ? { win: true, reason: 'timeoutEnemy' } : { win: false, reason: 'draw', draw: true });
    }
    this.updateClocks();
  }
  updateClocks() {
    const e = this.el; if (!e) return;
    e.playerClock.textContent = fmt(this.clock[this.pc]);
    e.enemyClock.textContent = (this.frozen && this.pos.turn === this.ec ? '* ' : '') + fmt(this.clock[this.ec]);
    e.playerClock.classList.toggle('low', this.clock[this.pc] < 10000);
    e.enemyClock.classList.toggle('low', this.clock[this.ec] < 10000);
    e.playerClock.classList.toggle('active', this.started && !this.over && this.pos.turn === this.pc);
    e.enemyClock.classList.toggle('active', this.started && !this.over && this.pos.turn === this.ec);
  }

  // ---------------------------------------------------------------- input
  sqAt(ev) {
    const rect = this.el.canvas.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (512 / rect.width), y = (ev.clientY - rect.top) * (512 / rect.height);
    const col = Math.floor(x / SQ), row = Math.floor(y / SQ);
    if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
    const f = this.flip ? 7 - col : col, r = this.flip ? row : 7 - row;
    return r * 8 + f;
  }
  onClick(ev) {
    if (!this.started || this.over || this.thinking || this.paused || this.pos.turn !== this.pc) return;
    const sq = this.sqAt(ev);
    if (sq >= 0) this.onSquare(sq);
  }
  onSquare(sq) {
    const p = this.pos.board[sq];
    if (this.banish) { if (this.banish.includes(sq)) this.doBanish(sq); else { this.banish = null; UI.toast(T('toast.banishCancel')); } return; }
    if (this.selected >= 0 && this.targets && this.targets.has(sq)) {
      const ms = this.targets.get(sq);
      if (ms.length > 1) this.askPromo(ms); else this.playerMove(ms[0]);
      return;
    }
    if (p && (p >> 3) === this.pc && sq !== this.selected) this.select(sq);
    else { this.selected = -1; this.targets = null; }
  }
  select(sq) {
    const t = new Map();
    for (const m of this.legalMoves) if (C.mFrom(m) === sq) { const to = C.mTo(m); if (!t.has(to)) t.set(to, []); t.get(to).push(m); }
    if (!t.size) { this.selected = -1; this.targets = null; return; }
    this.selected = sq; this.targets = t; UI.sfx('click');
  }
  askPromo(ms) {
    const order = [C.QUEEN, C.ROOK, C.BISHOP, C.KNIGHT];
    const btns = order.map(pt => {
      const m = ms.find(x => C.mPromo(x) === pt);
      return h('button', { class: 'btn promo', onclick: () => { this.hideOverlay(); this.playerMove(m); } }, h('img', { src: SP.pieceURL(C.mk(pt, C.WHITE)) }));
    });
    this.setOverlay(h('div', { class: 'overlay-card' }, h('h3', null, T('match.promote')), h('div', { class: 'row center' }, btns)));
  }
  playerMove(m) { this.hintMove = null; this.threatSqs = null; this.threatMove = null; this.doMove(m, true); }
  resign() {
    if (this.over || !this.started) return;
    if (!root.confirm(T('match.confirmResign'))) return;
    this.finish({ win: false, reason: 'resign' });
  }

  // ---------------------------------------------------------------- moves
  doMove(m, byPlayer) {
    this.tick();
    if (this.over) return;
    const from = C.mFrom(m), to = C.mTo(m), fl = C.mFlags(m), piece = this.pos.board[from];
    const capSq = (fl & C.F_CAP) ? ((fl & C.F_EP) ? to + ((piece >> 3) === C.WHITE ? -8 : 8) : to) : -1;
    const captured = capSq >= 0 ? this.pos.board[capSq] : 0, capType = captured & 7;
    const san = this.pos.san(m);
    const webbed = byPlayer && this.trait === 'spider' && this.pos.isAttacked(from, this.ec);
    if (this.ids) {
      const ids = this.ids; this.idHist.push(ids.slice());
      if (capSq >= 0 && ids[capSq]) { if (ids[capSq].medal) UI.toast(T('vet.fell', { name: ids[capSq].name }), 'bad'); ids[capSq] = null; }
      ids[to] = ids[from]; ids[from] = null;
      if (fl & C.F_CASTLE) { const r = to & 56, ks = (to & 7) === 6, rf = r + (ks ? 7 : 0), rt = r + (ks ? 5 : 3); ids[rt] = ids[rf]; ids[rf] = null; }
    }
    this.pos.make(m);
    this.log.push({ san, mover: byPlayer ? 'p' : 'e', cap: capType, from, to, m });
    const who = byPlayer ? this.pc : this.ec;
    this.clock[who] += this.inc[who];
    if (byPlayer) { this.playerMoves++; this.petrified = false; } else { this.enemyMoves++; this.frozen = false; }
    if (!byPlayer && this.trait === 'dragon' && this.enemyMoves % 5 === 0) this.breathe();
    if (byPlayer && captured && this.relics.includes('fang')) { this.clock[this.pc] += 2000; this.floatText(to, '+2s', '#ff8aa0'); }
    if (webbed) { this.clock[this.pc] = Math.max(1000, this.clock[this.pc] - 1000); this.floatText(to, '-1s', '#c8a0ff'); if (!this.webTold) { this.webTold = true; UI.toast(T('toast.trait.spider'), 'bad'); } }
    this.lastMove = { from, to, foe: !byPlayer };
    const t0 = performance.now();
    this.anim = { from, to, piece, t0, dur: 160 };
    this.anim2 = null;
    if (fl & C.F_CASTLE) { const r = to & 56, kside = (to & 7) === 6; this.anim2 = { from: r + (kside ? 7 : 0), to: r + (kside ? 5 : 3), t0, dur: 220 }; }
    this.selected = -1; this.targets = null;
    this.legalMoves = this.pos.legal();
    this.react({ byPlayer, captured, capSq, to, promo: !!(fl & C.F_PROMO), castle: !!(fl & C.F_CASTLE), check: this.pos.inCheck() });
    this.afterMove(byPlayer, capType, !!(fl & C.F_PROMO));
  }
  // sounds, board effects and the opponent's reaction to a move
  react(e) {
    const id = this.enemy.id, av = this.avatar;
    if (e.captured) {
      const val = PVAL[e.captured & 7], enemyLost = (e.captured >> 3) === this.ec;
      this.boom(e.capSq, e.captured, val);
      this.floatText(e.capSq, (enemyLost ? '+' : '-') + val, enemyLost ? '#ffd84a' : '#ff6a6a');
      if (enemyLost) {
        av.hurt(val, SP.pieceURL(this.look(e.captured), this.faction)); UI.sfx(val >= 5 ? 'death' : 'hit');
        if ((e.captured & 7) === C.QUEEN) av.say(line(id, 'queen'), 3200);
        if ((e.captured & 7) === C.QUEEN && this.trait === 'lich' && !this.phase2) this.lichPhase2();
        if (this.trait === 'shadowking' && !this.phase2 && this.material(this.ec) * 2 < this.hpMax) this.eclipse();
        if (this.trait === 'necromancer' && !this.howled && this.material(this.ec) * 2 < this.hpMax) {
          this.howled = true; UI.toast(T('toast.trait.necromancer'), 'bad'); UI.sfx('warn'); av.taunt(false);
          if (!this.relics.includes('iron')) { const amt = Math.min(10000, Math.max(0, this.clock[this.pc] - 2000)); this.clock[this.pc] -= amt; this.clock[this.ec] += amt; }
        }
        if (this.trait === 'werewolf' && !this.howled && this.material(this.ec) * 2 < this.hpMax) {
          this.howled = true; this.clock[this.ec] += 10000; UI.toast(T('toast.trait.werewolf'), 'bad'); av.taunt(false);
        }
      } else {
        av.taunt(true); UI.sfx('hurt');
        if (this.trait === 'necromancer') { this.clock[this.ec] += 4000; this.floatText(e.capSq, '+4s', '#9aff7a'); }
        if (this.trait === 'succubus' && (e.captured & 7) >= C.KNIGHT && this.items.length) {
          const it = this.items.splice(Math.floor(Math.random() * this.items.length), 1)[0]; this.stolen.push(it);
          UI.toast(T('toast.trait.succubus', { p: T('item.' + it + '.name') }), 'bad'); UI.sfx('hex');
        }
        if (this.trait === 'goblin' && this.cfg.onSteal) { const c = this.cfg.onSteal(2); if (c) UI.toast(T('toast.trait.goblin', { c }), 'bad'); }
        if (this.trait === 'vampire' && !this.relics.includes('iron')) { this.clock[this.pc] = Math.max(1000, this.clock[this.pc] - 2000); this.clock[this.ec] += 2000; this.floatText(e.capSq, '-2s', '#ff5a5a'); }
      }
    } else UI.sfx('move');
    if (e.castle) { this.floatText(e.to, T('fx.castle'), '#7ac0f0'); UI.sfx('castle'); }
    if (e.promo) {
      const [x, y] = this.xy(e.to);
      this.fx.push(this.burst(x + 32, y + 32, ['#ffe066', '#e8b84a', '#fffaf0', '#b57cff'], 26, 160));
      this.floatText(e.to, T('fx.promo'), '#ffd84a'); UI.sfx('promote');
      if (e.byPlayer) { av.shock(); av.say(line(id, 'promo'), 2800); } else av.taunt(true);
    }
    if (e.check) {
      const k = this.pos.kingSq[this.pos.turn], [x, y] = this.xy(k);
      this.fx.push({ kind: 'ring', cx: x + 32, cy: y + 32, r: 46, c: '#ff5a5a', t0: performance.now(), dur: 450 });
      UI.sfx('check');
      if (!e.captured && !e.promo) { if (e.byPlayer) { av.shock(); av.chatty('check', 0.4); } else av.taunt(false); }
      if (!e.byPlayer && this.trait === 'banshee') { this.clock[this.pc] = Math.max(1000, this.clock[this.pc] - 3000); this.floatText(k, '-3s', '#8fd0d8'); }
    }
  }
  // the young dragon's fire breath: burns 4 s off your clock around your king
  breathe() {
    const k = this.pos.kingSq[this.pc], [x, y] = this.xy(k);
    this.clock[this.pc] = Math.max(1000, this.clock[this.pc] - 4000);
    this.floatText(k, '-4s', '#ff9a3a'); UI.sfx('hurt');
    if (!UI.reduced) this.fx.push(this.burst(x + 32, y + 32, ['#ffd84a', '#ff9a3a', '#e0402a', '#7a2a1a'], 30, 120));
    if (!this.fireTold) { this.fireTold = true; UI.toast(T('toast.trait.dragon'), 'bad'); }
    this.avatar.taunt(false);
  }
  // the Shadow King's eclipse (below half health): steals 10 s and the music speeds up
  eclipse() {
    this.phase2 = true; this.avatar.stage.classList.add('phase2'); UI.music('boss2');
    if (!this.relics.includes('iron')) { const amt = Math.min(10000, Math.max(0, this.clock[this.pc] - 2000)); this.clock[this.pc] -= amt; this.clock[this.ec] += amt; }
    UI.toast(T('toast.trait.shadowking'), 'bad'); UI.sfx('warn');
  }
  lichPhase2() {
    this.phase2 = true; this.avatar.stage.classList.add('phase2'); UI.music('boss2');
    if (!this.relics.includes('iron')) { const amt = Math.min(8000, Math.max(0, this.clock[this.pc] - 2000)); this.clock[this.pc] -= amt; this.clock[this.ec] += amt; }
    UI.toast(T('toast.trait.lich'), 'bad'); UI.sfx('warn');
  }
  afterMove(byPlayer, capType, promoted) {
    const st = this.pos.gameStatus(), o = this.obj;
    if (!byPlayer && this.trait === 'medusa' && this.enemyMoves === 6) { this.petrified = true; UI.toast(T('toast.trait.medusa'), 'bad'); this.avatar.taunt(false); }
    let res = null;
    if (st.over) {
      if (st.result === 'checkmate') res = st.winner === this.pc ? { win: true, reason: 'mate' } : { win: false, reason: 'mated' };
      else if (o.type === 'survive') res = { win: true, reason: 'survivedDraw' };
      else res = { win: false, reason: 'draw', draw: true, detail: st.result };
    } else if (byPlayer) {
      if (o.type === 'captureQueen' && capType === C.QUEEN) res = { win: true, reason: 'queen' };
      else if (o.type === 'promote' && promoted) res = { win: true, reason: 'promoted' };
      else if (o.type === 'capture' && this.captures() >= o.n) res = { win: true, reason: 'captured' };
      else if ((o.type === 'captureQueen' || o.type === 'mateIn') && this.playerMoves >= o.n) res = { win: false, reason: 'limit' };
    } else if (o.type === 'survive' && this.playerMoves >= o.n) res = { win: true, reason: 'survived' };
    this.updateHud();
    if (res) { this.finish(res); return; }
    if (this.relics.includes('lantern')) this.markThreats();   // the lantern keeps the Watchtower on
    if (this.pos.turn === this.ec) this.scheduleAI();
  }
  captures() { return this.log.filter(l => l.mover === 'p' && l.cap).length; }

  scheduleAI() {
    if (this.over || this.destroyed) return;
    this.thinking = true; this.updateHud();
    setTimeout(() => this.aiMove(), 240);
  }
  maybeEnemyItems() {
    const en = this.enemy;
    if (en.thief > 0 && !this.relics.includes('iron') && Math.random() < 0.28 && this.clock[this.pc] > 20000) {
      en.thief--; const amt = 8000;
      this.clock[this.pc] -= amt; this.clock[this.ec] += amt;
      UI.toast(T('toast.enemyThief', { s: 8 }), 'bad'); UI.sfx('warn'); this.avatar.taunt(false);
    }
    if (en.hourglass > 0 && this.clock[this.ec] < 25000) {
      en.hourglass--; this.clock[this.ec] += 15000;
      UI.toast(T('toast.enemyHourglass'), 'bad');
    }
  }
  aiMove() {
    if (this.over || this.destroyed) return;
    this.maybeEnemyItems();
    const budget = Math.max(50, Math.min(this.tier.timeMs, this.clock[this.ec] * 0.05));
    const r = AI.choose(this.pos, { depth: this.enemy.depth || this.tier.depth, timeMs: budget, style: this.enemy.style, blunder: this.enemy.blunder != null ? this.enemy.blunder : this.tier.blunder });
    this.thinking = false;
    if (!r) { this.afterMove(false, 0); return; }
    this.doMove(r.move, false);
  }

  // ---------------------------------------------------------------- potions
  canUseItems() { return this.started && !this.over && !this.thinking && !this.paused && this.pos.turn === this.pc; }
  useItem(id, free) {
    if (!this.canUseItems()) return;
    const idx = this.items.indexOf(id);
    const useFree = id === 'hint' && free && this.freeHints > 0;
    if (!useFree && idx < 0) return;
    // the witch's hex locks one copy: with a stack you can still drink the others
    if (id === this.hexed && !useFree && this.items.filter(x => x === id).length < 2) { UI.toast(T('toast.hexed'), 'bad'); UI.sfx('hex'); return; }
    if (this.trait === 'gargoyle' && !this.taxed) { this.taxed = true; this.clock[this.pc] = Math.max(1000, this.clock[this.pc] - 5000); UI.toast(T('toast.trait.gargoyle'), 'bad'); }
    const consume = () => { if (useFree) this.freeHints--; else this.items.splice(this.items.indexOf(id), 1); };
    switch (id) {
      case 'rewind': {
        const n = this.log.length;
        if (n < 2 || this.log[n - 1].mover !== 'e' || this.log[n - 2].mover !== 'p') { UI.toast(T('toast.noRewind'), 'bad'); return; }
        this.pos.unmake(); this.pos.unmake(); this.log.pop(); this.log.pop();
        if (this.ids) { this.idHist.pop(); this.ids = this.idHist.pop(); }
        this.playerMoves--; this.enemyMoves--;
        const prev = this.log[this.log.length - 1];
        this.lastMove = prev ? { from: prev.from, to: prev.to, foe: prev.mover === 'e' } : null;
        this.legalMoves = this.pos.legal(); this.selected = -1; this.targets = null; this.hintMove = null; this.threatSqs = null; this.threatMove = null; this.anim = null; this.anim2 = null; this.fx = [];
        if (this.relics.includes('lantern')) this.markThreats();
        break;
      }
      case 'hint': {
        consume();
        this.paused = true; this.updateHud();
        setTimeout(() => {
          if (this.destroyed) return;
          const r = AI.hint(this.pos);
          this.hintMove = r ? r.move : null;
          this.paused = false; this.last = performance.now(); this.updateHud();
          // a full tip: arrow and squares on the board, plus the move in words ("Knight to f3")
          if (r) UI.toast(T('toast.hintMove', { piece: T('piece.' + PNAME[this.pos.board[C.mFrom(r.move)] & 7]), sq: C.sqName(C.mTo(r.move)), san: this.pos.san(r.move) }));
        }, 30);
        UI.sfx('potion'); UI.toast(T('toast.potion.hint'));
        return;
      }
      case 'foresight': {
        // what the monster would play if it were its turn now: flip the side to move and ask the AI
        if (this.pos.inCheck()) { UI.toast(T('toast.noForesight'), 'bad'); return; }
        const parts = this.pos.toFEN().split(' '); parts[1] = this.ec === C.WHITE ? 'w' : 'b'; parts[3] = '-';
        const p2 = C.Position.fromFEN(parts.join(' '));
        consume(); this.paused = true; this.updateHud();
        setTimeout(() => {
          if (this.destroyed) return;
          const r = p2.legal().length ? AI.choose(p2, { depth: 4, timeMs: 500, style: this.enemy.style, blunder: 0 }) : null;
          this.threatMove = r ? r.move : null;
          this.paused = false; this.last = performance.now(); this.updateHud();
          if (r) UI.toast(T('toast.foresightMove', { san: p2.san(r.move) }), 'bad');
        }, 30);
        UI.sfx('potion'); UI.toast(T('toast.potion.foresight'));
        return;
      }
      case 'banish': {
        const ok = this.banishable();
        if (!ok.length) { UI.toast(T('toast.noBanish'), 'bad'); return; }
        this.banish = ok; this.selected = -1; this.targets = null;
        UI.toast(T('toast.banishPick')); UI.sfx('click');
        return;   // drunk when you pick the pawn (doBanish)
      }
      case 'haste': this.inc[this.pc] += 3000; break;
      case 'midas': if (this.midas) { UI.toast(T('toast.midasDone'), 'bad'); return; } this.midas = true; break;
      case 'threats': this.markThreats(); break;
      case 'hourglass': this.clock[this.pc] += 15000; break;
      case 'thief': { const amt = Math.min(10000, Math.max(0, this.clock[this.ec] - 1000)); this.clock[this.ec] -= amt; this.clock[this.pc] += amt; break; }
      case 'freeze': this.frozen = true; break;
      default: return;
    }
    consume();
    UI.sfx('potion'); UI.toast(T('toast.potion.' + id));
    this.updateHud();
  }

  markThreats() {
    const mine = [], theirs = [], b = this.pos.board;
    for (let s = 0; s < 64; s++) {
      const p = b[s]; if (!p) continue;
      if ((p >> 3) === this.pc) { if (this.pos.isAttacked(s, this.ec)) mine.push(s); } else if (this.pos.isAttacked(s, this.pc)) theirs.push(s);
    }
    this.threatSqs = { mine, theirs };
  }
  // enemy pawns the Banishment potion may take: never one whose removal leaves the monster's king in check
  banishable() {
    const b = this.pos.board, out = [], pawn = C.mk(C.PAWN, this.ec);
    for (let s = 0; s < 64; s++) {
      if (b[s] !== pawn) continue;
      b[s] = 0; const bad = this.pos.isAttacked(this.pos.kingSq[this.ec], this.pc); b[s] = pawn;
      if (!bad) out.push(s);
    }
    return out;
  }
  doBanish(sq) {
    this.banish = null;
    const idx = this.items.indexOf('banish'); if (idx < 0) return;
    this.items.splice(idx, 1);
    const p = this.pos.board[sq];
    // not a move: the pawn just vanishes. The log entry blocks Rewind past it and lets the review replay it.
    banishPawn(this.pos, sq);
    this.log.push({ san: '\u2620' + C.sqName(sq), mover: 'x', cap: 0, from: sq, to: sq, banish: sq });
    this.legalMoves = this.pos.legal(); this.hintMove = null; this.threatMove = null;
    if (this.threatSqs) this.markThreats();
    this.boom(sq, p, 1); UI.sfx('potion'); UI.toast(T('toast.potion.banish'));
    this.updateHud();
  }

  // ---------------------------------------------------------------- end
  finish(res) {
    if (this.over) return;
    this.over = true; this.thinking = false; this.result = res;
    this.hintMove = null; this.threatSqs = null; this.threatMove = null; this.banish = null;
    UI.music(null); UI.sfx(res.win ? 'win' : 'lose');
    if (res.reason === 'mate' || res.reason === 'mated') {
      const k = this.pos.kingSq[res.win ? this.ec : this.pc];
      this.fall = { sq: k, t0: performance.now() }; this.boom(k, C.mk(C.KING, res.win ? this.ec : this.pc), 9, true);
      if (res.win) UI.sfx('death');
    }
    this.updateHud();
    this.avatar.end(!res.win && !res.draw, !!res.draw && res.reason !== 'survivedDraw');
    setTimeout(() => { if (!this.destroyed) this.cfg.onEnd(res, this); }, 700);
  }
  showResult(title, text, buttons, good) {
    this.resultArgs = [title, text, buttons, good];
    const canReplay = this.cfg.review !== false && this.log.length > 0;
    const canReview = canReplay && this.log.filter(l => l.mover === 'p').length >= 2;
    this.el.replayButton = canReplay ? h('button', { class: 'btn small', onclick: () => this.replay() }, T('replay.button')) : null;
    this.setOverlay(h('div', { class: 'overlay-card ' + (good ? 'good' : 'bad') },
      h('h2', null, title), h('p', null, text),
      h('div', { class: 'row center' }, buttons.map(b => h('button', { class: 'btn ' + (b.cls || ''), onclick: b.onClick }, b.label))),
      canReplay ? h('div', { class: 'row center review-btn' }, this.el.replayButton,
        canReview ? h('button', { class: 'btn small', onclick: () => this.review() }, T('review.button')) : null) : null));
  }

  // The replay has its own board snapshots; stepping through them cannot change the result or live board.
  replay() {
    if (this.replayPanel) return;
    if (!this.replayFens) {
      const pos = C.Position.fromFEN(this.cfg.fen);
      this.replayFens = [pos.toFEN()];
      for (const l of this.log) {
        if (l.banish != null) banishPawn(pos, l.banish);
        else pos.make(l.m);
        this.replayFens.push(pos.toFEN());
      }
    }
    const last = this.log.length;
    let index = 0;
    const info = h('div', { class: 'replay-info', role: 'status' });
    const button = (label, onclick) => h('button', { class: 'btn small', onclick }, label);
    const jump = n => {
      index = Math.max(0, Math.min(last, n));
      this.reviewPos = C.Position.fromFEN(this.replayFens[index]);
      const l = this.log[index - 1];
      this.replayLast = l && l.mover !== 'x' ? { from: l.from, to: l.to, foe: l.mover === 'e' } : null;
      const caption = !l ? T('replay.initial') : l.mover === 'x' ? T('replay.banish', { sq: C.sqName(l.banish) })
        : (l.mover === 'p' ? T('match.you') : T('enemy.' + this.enemy.id + '.name')) + ': ' + l.san;
      info.textContent = T('replay.step', { a: index, n: last }) + ' · ' + caption;
      first.disabled = prev.disabled = index === 0;
      next.disabled = end.disabled = index === last;
    };
    const first = button(T('replay.first'), () => jump(0)), prev = button(T('replay.prev'), () => jump(index - 1));
    const next = button(T('replay.next'), () => jump(index + 1)), end = button(T('replay.last'), () => jump(last));
    const close = button(T('review.back'), () => {
      this.reviewPos = this.replayLast = null;
      this.replayPanel.remove(); this.replayPanel = null;
      this.el.root.classList.remove('replaying');
      this.showResult(...this.resultArgs);
      if (this.el.replayButton.focus) this.el.replayButton.focus();
    });
    this.hideOverlay();
    this.el.root.classList.add('replaying');
    this.replayPanel = h('div', { class: 'panel replay-panel' }, h('div', { class: 'panel-title' }, T('replay.title')),
      info, h('div', { class: 'replay-controls' }, first, prev, next, end), close);
    this.el.right.appendChild(this.replayPanel);
    jump(0);
    if (next.focus) next.focus();

  }

  // ---------------------------------------------------------------- post-battle review
  // Replays the game and searches each of your moves to find the costliest one,
  // then shows that position with your move (red) and a better one (gold).
  // Runs in small chunks so the page never freezes.
  review() {
    if (this.reviewing) return;
    UI.sfx('click');
    if (this.reviewed) { this.showReview(this.reviewed); return; }
    const prog = h('p', { class: 'muted' }, T('review.analyzing', { a: 0, n: 0 }));
    this.setOverlay(h('div', { class: 'overlay-card' }, h('h3', null, T('review.title')), prog));
    this.reviewing = true;
    const pos = C.Position.fromFEN(this.cfg.fen), log = this.log, mine = log.filter(l => l.mover === 'p').length;
    const clamp = v => Math.max(-3000, Math.min(3000, v)), opts = { depth: 3, timeMs: 60, style: 'balanced', blunder: 0 };
    let i = 0, n = 0, worst = null;
    const step = () => {
      if (this.destroyed) return;
      const t0 = performance.now();
      while (i < log.length && performance.now() - t0 < 40) {
        const l = log[i++];
        if (l.banish != null) { banishPawn(pos, l.banish); continue; }
        if (l.mover === 'p') {
          n++;
          const best = pos.legal().length > 1 ? AI.choose(pos, opts) : null;
          if (best && best.move !== l.m) {
            const fen = pos.toFEN(), bestSan = pos.san(best.move);
            pos.make(l.m);
            const st = pos.gameStatus(), reply = st.over ? null : AI.choose(pos, opts);
            const played = st.over ? (st.result === 'checkmate' ? AI.MATE : 0) : reply && reply.depth ? -reply.score : null;
            pos.unmake();
            const loss = played == null ? 0 : clamp(best.score) - clamp(played);
            if (loss >= 150 && (!worst || loss > worst.loss)) worst = { loss, fen, played: l, best: best.move, bestSan, num: n, mate: best.score > AI.MATE - 100 };
          }
        }
        pos.make(l.m);
      }
      prog.textContent = T('review.analyzing', { a: n, n: mine });
      if (i < log.length) setTimeout(step, 0);
      else { this.reviewing = false; this.reviewed = worst || { none: true }; this.showReview(this.reviewed); }
    };
    setTimeout(step, 30);
  }
  showReview(r) {
    const back = () => { this.reviewPos = null; this.reviewArrows = null; this.showResult(...this.resultArgs); };
    if (r.none) {
      this.setOverlay(h('div', { class: 'overlay-card good' }, h('h3', null, T('review.title')), h('p', null, T('review.clean')),
        h('button', { class: 'btn', onclick: back }, T('review.back'))));
      return;
    }
    this.reviewPos = C.Position.fromFEN(r.fen);
    this.reviewArrows = [{ from: r.played.from, to: r.played.to, c: 'rgba(224,82,79,0.9)' }, { from: C.mFrom(r.best), to: C.mTo(r.best), c: 'rgba(232,184,74,0.95)' }];
    const gain = r.mate ? T('review.mate') : T('review.gain', { v: (r.loss / 100).toFixed(1) });
    this.setOverlay(h('div', { class: 'overlay-card review-card' },
      h('div', null, h('b', null, T('review.move', { n: r.num })), ' ', h('span', { class: 'bad' }, r.played.san), ' \u2192 ', T('review.better'), ' ', h('b', { class: 'gold' }, r.bestSan)),
      h('div', { class: 'muted small' }, gain + ' ' + T('review.legend')),
      h('button', { class: 'btn small', onclick: back }, T('review.back'))));
    this.el.overlay.classList.add('review');
  }

  // ---------------------------------------------------------------- hud
  updateHud() {
    const e = this.el; if (!e) return;
    const o = this.obj;
    e.objText.textContent = T('obj.' + o.type, { n: o.n });
    e.objProg.textContent = o.type === 'capture' ? T('obj.captureProgress', { a: this.captures(), n: o.n })
      : (o.type === 'mate' || o.type === 'promote') ? '' : T('obj.progress', { a: this.playerMoves, n: o.n });
    e.log.innerHTML = '';
    for (const l of this.log) e.log.appendChild(h('span', { class: 'mv ' + l.mover }, l.san));
    e.log.scrollTop = e.log.scrollHeight;
    e.capTop.innerHTML = ''; e.capBottom.innerHTML = '';
    for (const l of this.log) {
      if (!l.cap) continue;
      if (l.mover === 'e') e.capTop.appendChild(h('img', { src: SP.pieceURL(C.mk(l.cap, C.WHITE)) }));
      else e.capBottom.appendChild(h('img', { src: SP.pieceURL(C.mk(l.cap, C.BLACK), this.faction) }));
    }
    let st;
    if (!this.started) st = T('match.ready');
    else if (this.over) st = T('match.over');
    else if (this.paused) st = T('match.thinkingHint');
    else if (this.pos.turn === this.pc) st = this.pos.inCheck() ? T('match.yourTurnCheck') : T('match.yourTurn');
    else st = T('match.enemyTurn');
    e.status.textContent = st;
    e.think.textContent = this.thinking ? ' ...' : '';
    if (!this.over) this.avatar.setThinking(this.thinking);
    const hp = this.material(this.ec); this.hpMax = Math.max(this.hpMax, hp); this.avatar.setHP(hp, this.hpMax);
    e.items.innerHTML = '';
    const counts = {};
    for (const it of this.items) counts[it] = (counts[it] || 0) + 1;
    const list = Object.keys(counts).map(id => ({ id, n: counts[id], free: false }));
    if (this.freeHints > 0) list.unshift({ id: 'hint', n: this.freeHints, free: true });
    if (!list.length) e.items.appendChild(h('div', { class: 'muted small' }, T('match.noPotions')));
    const can = this.canUseItems();
    for (const it of list) {
      const P = D.POTIONS[it.id], hex = it.id === this.hexed && !it.free, left = it.n - (hex ? 1 : 0);   // how many you can still drink
      e.items.appendChild(h('button', {
        class: 'item' + (can ? '' : ' disabled') + (hex && !left ? ' hexed' : ''), title: T('item.' + it.id + '.name') + ': ' + T('item.' + it.id + '.desc'),
        onclick: () => this.useItem(it.id, it.free),
      }, h('span', { class: 'pot' }, h('img', { src: SP.iconURL('potion', P.color, { glyph: P.glyph }) }), h('span', { class: 'pot-n' + (left ? '' : ' zero') }, left)),
        h('span', { class: 'item-name' }, T('item.' + it.id + '.name')),
        hex ? h('span', { class: 'badge hex' }, T('match.hexed')) : null, it.free ? h('span', { class: 'badge free' }, T('match.free')) : null));
    }
    this.updateClocks();
  }

  material(color) { let v = 0; for (const p of this.pos.board) if (p && (p >> 3) === color) v += PVAL[p & 7]; return v; }

  // ---------------------------------------------------------------- draw
  xy(sq) {
    const f = sq & 7, r = sq >> 3;
    return [(this.flip ? 7 - f : f) * SQ, (this.flip ? r : 7 - r) * SQ];
  }
  drawLoop() {
    if (this.destroyed) return;
    this.draw();
    this.raf = requestAnimationFrame(() => this.drawLoop());
  }
  // your pieces are always drawn in ivory and the monster's in its theme (or crimson),
  // whichever side of the board each one plays
  look(p) { return C.mk(p & 7, (p >> 3) === this.pc ? C.WHITE : C.BLACK); }
  pieceImg(p) { return SP.pieceCanvas(this.look(p), (p >> 3) === this.ec ? this.faction : null); }
  drawPiece(ctx, p, x, y) {
    const glow = (p >> 3) === this.ec && this.faction && SP.FACTIONS[this.faction].glow;
    if (glow) { ctx.shadowColor = glow; ctx.shadowBlur = 10; }
    ctx.drawImage(this.pieceImg(p), x, y, SQ, SQ);
    if (glow) ctx.shadowBlur = 0;
  }

  // ---------------------------------------------------------------- board effects
  burst(cx, cy, colors, n, power) {
    const parts = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = 50 + Math.random() * power;
      parts.push({ vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90, s: 3 + Math.floor(Math.random() * 4), c: colors[i % colors.length] });
    }
    return { kind: 'burst', cx, cy, parts, t0: performance.now(), dur: 750 };
  }
  boom(sq, piece, val, big) {
    const [x, y] = this.xy(sq), t0 = performance.now();
    if (UI.reduced) return;   // option: no particles, flashes or shake
    const enemy = (piece >> 3) === this.ec, pal = enemy && this.faction ? SP.factionPal(SP.FACTIONS[this.faction]) : null;
    const colors = pal ? [pal[2], pal[3], pal[4], pal[9]] : enemy ? ['#e5808c', '#b8384a', '#7e2331', '#561823'] : ['#fffaf0', '#eadfc4', '#b5a07a', '#8a7650'];
    this.fx.push(this.burst(x + 32, y + 32, colors, 10 + val * 3 + (big ? 20 : 0), 110 + val * 18));
    if (!big) this.fx.push({ kind: 'ghost', x, y, piece, t0, dur: 650 });
    this.fx.push({ kind: 'ring', cx: x + 32, cy: y + 32, r: 34 + val * 5, c: 'rgba(255,255,255,0.9)', t0, dur: 420 });
    if (this.el && this.el.boardwrap) restartAnim(this.el.boardwrap, val >= 5 ? 'shake-lg' : 'shake');
  }
  floatText(sq, text, color) {
    const [x, y] = this.xy(sq);
    this.fx.push({ kind: 'text', cx: Math.max(56, Math.min(456, x + 32)), cy: y + 18, text, color, t0: performance.now(), dur: 1100 });
  }
  drawFx(ctx, now) {
    this.fx = this.fx.filter(f => now - f.t0 < f.dur);
    for (const f of this.fx) {
      const t = (now - f.t0) / f.dur, sec = (now - f.t0) / 1000;
      ctx.globalAlpha = Math.max(0, 1 - t);
      if (f.kind === 'burst') {
        for (const q of f.parts) { ctx.fillStyle = q.c; ctx.fillRect(Math.round(f.cx + q.vx * sec), Math.round(f.cy + q.vy * sec + 320 * sec * sec), q.s, q.s); }
      } else if (f.kind === 'ghost') {
        ctx.save(); ctx.translate(f.x + 32, f.y + 32 - 46 * t); ctx.rotate(t * 1.4 * (f.x > 256 ? -1 : 1)); ctx.scale(1 + 0.5 * t, 1 + 0.5 * t);
        ctx.drawImage(this.pieceImg(f.piece), -32, -32, SQ, SQ); ctx.restore();
      } else if (f.kind === 'ring') {
        ctx.strokeStyle = f.c; ctx.lineWidth = 5 * (1 - t) + 1;
        ctx.beginPath(); ctx.arc(f.cx, f.cy, 8 + f.r * t, 0, 6.3); ctx.stroke();
      } else if (f.kind === 'text') {
        ctx.globalAlpha = t < 0.7 ? 1 : (1 - t) / 0.3;
        const yy = f.cy - 34 * Math.min(1, t * 2);
        ctx.font = 'bold 22px "Trebuchet MS", sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 5; ctx.strokeStyle = '#1a1022';
        ctx.strokeText(f.text, f.cx, yy); ctx.fillStyle = f.color; ctx.fillText(f.text, f.cx, yy); ctx.textAlign = 'left';
      }
    }
    ctx.globalAlpha = 1;
  }

  arrow(ctx, from, to, color) {
    const [x0, y0] = this.xy(from), [x1, y1] = this.xy(to);
    const ax = x0 + 32, ay = y0 + 32, bx = x1 + 32, by = y1 + 32, ang = Math.atan2(by - ay, bx - ax);
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 8; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx - Math.cos(ang) * 14, by - Math.sin(ang) * 14); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx, by);
    ctx.lineTo(bx - Math.cos(ang - 0.5) * 22, by - Math.sin(ang - 0.5) * 22);
    ctx.lineTo(bx - Math.cos(ang + 0.5) * 22, by - Math.sin(ang + 0.5) * 22);
    ctx.closePath(); ctx.fill();
  }
  draw() {
    const ctx = this.ctx; if (!ctx) return;
    const P = this.reviewPos || this.pos, b = P.board, now = performance.now();
    for (let sq = 0; sq < 64; sq++) {
      const [x, y] = this.xy(sq);
      ctx.fillStyle = (((sq & 7) + (sq >> 3)) & 1) ? COL.light : COL.dark;
      ctx.fillRect(x, y, SQ, SQ);
    }
    ctx.font = 'bold 11px monospace'; ctx.fillStyle = 'rgba(255,255,255,0.55)';
    for (let i = 0; i < 8; i++) {
      ctx.fillText('abcdefgh'[this.flip ? 7 - i : i], i * SQ + SQ - 11, 8 * SQ - 4);
      ctx.fillText(String((this.flip ? i : 7 - i) + 1), 3, i * SQ + 12);
    }
    const fillSq = (sq, color) => { const p = this.xy(sq); ctx.fillStyle = color; ctx.fillRect(p[0], p[1], SQ, SQ); };
    const last = this.reviewPos ? this.replayLast : this.lastMove;
    if (last) {
      // last move: where it came from (faint, hollow ring) and where it went (strong, framed). Gold = yours, blue = the monster's.
      const L = last, c = (L.foe ? COL.lastFoe : COL.last).join(','), [fx, fy] = this.xy(L.from), [tx, ty] = this.xy(L.to);
      ctx.fillStyle = 'rgba(' + c + ',0.30)'; ctx.fillRect(fx, fy, SQ, SQ);
      ctx.strokeStyle = 'rgba(' + c + ',0.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(fx + 32, fy + 32, 10, 0, 6.3); ctx.stroke();
      ctx.fillStyle = 'rgba(' + c + ',0.50)'; ctx.fillRect(tx, ty, SQ, SQ);
      ctx.strokeStyle = 'rgba(' + c + ',0.95)'; ctx.lineWidth = 4; ctx.strokeRect(tx + 2, ty + 2, SQ - 4, SQ - 4);
    }
    if (this.threatSqs) { this.threatSqs.mine.forEach(s => fillSq(s, COL.threatMine)); this.threatSqs.theirs.forEach(s => fillSq(s, COL.threatTheirs)); }
    if (this.selected >= 0 && !this.reviewPos) fillSq(this.selected, COL.sel);
    if (this.hintMove && !this.reviewPos) { fillSq(C.mFrom(this.hintMove), 'rgba(232,184,74,0.45)'); fillSq(C.mTo(this.hintMove), 'rgba(232,184,74,0.45)'); }
    if (this.banish) this.banish.forEach(s => fillSq(s, 'rgba(154,95,214,0.6)'));
    if ((!this.over || this.replayPanel) && P.inCheck()) {
      const [x, y] = this.xy(P.kingSq[P.turn]);
      const g = ctx.createRadialGradient(x + 32, y + 32, 4, x + 32, y + 32, 34);
      g.addColorStop(0, 'rgba(224,82,79,0.95)'); g.addColorStop(1, 'rgba(224,82,79,0)');
      ctx.fillStyle = g; ctx.fillRect(x, y, SQ, SQ);
    }
    const live = a => a && now - a.t0 < a.dur && b[a.to] ? a : null;
    const anim = this.anim = this.reviewPos ? null : live(this.anim), anim2 = this.anim2 = this.reviewPos ? null : live(this.anim2);
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq]; if (!p) continue;
      if ((anim && sq === anim.to) || (anim2 && sq === anim2.to)) continue;
      const [x, y] = this.xy(sq);
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.ellipse(x + 32, y + 56, 20, 5, 0, 0, 6.3); ctx.fill();
      if (this.fall && this.fall.sq === sq && !this.reviewPos) {
        const k = Math.min(1, (now - this.fall.t0) / 500), ease = 1 - (1 - k) * (1 - k);
        ctx.save(); ctx.translate(x + 50, y + 58); ctx.rotate(ease * 1.45); this.drawPiece(ctx, p, -50, -58); ctx.restore();
      } else this.drawPiece(ctx, p, x, y);
      const v = !this.reviewPos && this.ids && this.ids[sq];
      if (v && v.medal) {   // veteran medal in the corner of the square
        ctx.fillStyle = '#1a1022'; ctx.beginPath(); ctx.arc(x + 54, y + 10, 7, 0, 6.3); ctx.fill();
        ctx.fillStyle = D.VET.colors[v.medal - 1]; ctx.beginPath(); ctx.arc(x + 54, y + 10, 5, 0, 6.3); ctx.fill();
      }
    }
    for (const a of [anim, anim2]) {
      if (!a) continue;
      const t = (now - a.t0) / a.dur, k = t * t * (3 - 2 * t);
      const [x0, y0] = this.xy(a.from), [x1, y1] = this.xy(a.to);
      this.drawPiece(ctx, b[a.to], x0 + (x1 - x0) * k, y0 + (y1 - y0) * k - Math.sin(k * Math.PI) * 10);
    }
    if (this.targets && !this.reviewPos) {
      for (const sq of this.targets.keys()) {
        const [x, y] = this.xy(sq);
        if (b[sq]) { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x + 32, y + 32, 27, 0, 6.3); ctx.stroke(); }
        else { ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.arc(x + 32, y + 32, 9, 0, 6.3); ctx.fill(); }
      }
    }
    if (this.hintMove) this.arrow(ctx, C.mFrom(this.hintMove), C.mTo(this.hintMove), 'rgba(232,184,74,0.9)');
    if (this.threatMove && !this.reviewPos) this.arrow(ctx, C.mFrom(this.threatMove), C.mTo(this.threatMove), 'rgba(224,82,79,0.85)');
    if (this.reviewArrows && this.reviewPos) for (const a of this.reviewArrows) this.arrow(ctx, a.from, a.to, a.c);
    if (!this.reviewPos) this.drawFx(ctx, now);
  }
}

root.Match = Match;
})(window);
