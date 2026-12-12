import Phaser from 'phaser';
import { drawBg, launchConfetti } from '@shared/phaserUtils';
import { createEndPopup } from '@shared/endPopup';
import { C, T, F } from '@shared/theme';
import { sounds, playTone } from '@shared/audio';
import { shuffle } from '@shared/utils';
import { CONFETTI_EMOJIS, PICTURES, SIZES, fullKey, fullUrl, loadSave, storeSave } from '../data';
import { ghostCanvas, glowCanvas, makeCut, pieceCanvas, type Cut } from '../cut';
import { say, hush } from '../speech';

const W = 420, H = 780;
// The board (the picture is 4:3) and the tray the loose pieces start in.
const BW = 380, BH = 285, BX = (W - BW) / 2, BY = 92;
// The tray stops short of the bottom-left corner, where the voice switch sits.
const TX = 12, TY = 404, TW = W - 24, TH = 322;
/** Texture pixels per game unit, so pieces stay sharp on retina screens. */
const TEX = 2;
/** How much of the grey picture shows through on the board (the guide). */
const GHOST = 0.2;

const D_PLACED = 1, D_LOOSE = 10, D_DRAG = 60, D_DONE = 50;
const CHEERS = ['Yes!', 'Good job!', 'It fits!', 'Well done!', 'Nice one!'];

interface Piece {
  img: Phaser.GameObjects.Image;
  r: number; c: number;
  /** Where it belongs on the board (centre). */
  sx: number; sy: number;
  /** Where it rests in the tray, and how small it is drawn there. */
  hx: number; hy: number; rest: number;
  placed: boolean;
  misses: number;
}

export class GameScene extends Phaser.Scene {
  private picture = loadSave().picture;
  private size = loadSave().size;
  private cut!: Cut;
  private pieces: Piece[] = [];
  private texKeys: string[] = [];
  private placed = 0;
  private topDepth = D_LOOSE;
  private busy = false;
  private countTxt!: Phaser.GameObjects.Text;
  private full!: Phaser.GameObjects.Image;
  private glow?: Phaser.GameObjects.Image;
  private idleTimer?: Phaser.Time.TimerEvent;
  private endOverlay!: ReturnType<typeof createEndPopup>;

  constructor() { super('GameScene'); }

  init(data: { picture?: number; size?: number }): void {
    // "Again" restarts without data and keeps the picture and size being played.
    if (typeof data?.picture === 'number') this.picture = data.picture;
    if (typeof data?.size === 'number') this.size = data.size;
  }

  preload(): void {
    const id = PICTURES[this.picture].id;
    if (!this.textures.exists(fullKey(id))) this.load.image(fullKey(id), fullUrl(id));
  }

  create(): void {
    // Scene instances are reused across restarts (D-005): reset everything.
    this.texKeys.forEach(k => { if (this.textures.exists(k)) this.textures.remove(k); });
    this.texKeys = [];
    this.pieces = [];
    this.placed = 0;
    this.topDepth = D_LOOSE;
    this.busy = false;
    this.glow = undefined;
    this.idleTimer = undefined;

    const pic = PICTURES[this.picture], size = SIZES[this.size];
    this.cut = makeCut(size.cols, size.rows, BW, BH);

    drawBg(this);
    this.buildHeader(pic.name);
    this.buildBoard(pic.id);
    this.buildPieces(pic.id);

    this.endOverlay = createEndPopup(this, W, H, {
      onPlayAgain: () => this.scene.restart(),
      onHome:      () => this.scene.start('TitleScene'),
      onAllGames:  () => { window.location.href = '../'; },
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => hush());

    say(`Let's make ${pic.spoken}!`);
    this.armIdleHint();
  }

  private texture(key: string, canvas: HTMLCanvasElement): string {
    if (this.textures.exists(key)) this.textures.remove(key);
    this.textures.addCanvas(key, canvas);
    this.texKeys.push(key);
    return key;
  }

  private source(id: string): HTMLImageElement {
    return this.textures.get(fullKey(id)).getSourceImage() as HTMLImageElement;
  }

  // ─── Header ────────────────────────────────────────────────────────────

  private buildHeader(name: string): void {
    this.add.text(22, 40, name, { fontFamily: F.head, fontSize: '22px', color: T.main }).setOrigin(0, 0.5);

    const pill = (x: number, w: number): Phaser.GameObjects.Graphics => {
      const g = this.add.graphics();
      g.fillStyle(C.white, 1);
      g.fillRoundedRect(x, 22, w, 36, 18);
      g.lineStyle(1.5, C.lavender, 0.4);
      g.strokeRoundedRect(x, 22, w, 36, 18);
      return g;
    };
    pill(W - 112, 96);
    this.countTxt = this.add.text(W - 64, 40, '', { fontFamily: F.head, fontSize: '15px', color: T.main }).setOrigin(0.5);
    this.renderCount();

    // Peek: show the finished picture for a moment.
    pill(W - 172, 52);
    this.add.text(W - 146, 40, '👀', { fontSize: '19px' }).setOrigin(0.5);
    this.add.zone(W - 146, 40, 60, 48).setInteractive({ cursor: 'pointer' }).on('pointerdown', () => this.peek());
  }

  private renderCount(): void {
    this.countTxt.setText(`🧩 ${this.placed}/${this.pieces.length || SIZES[this.size].pieces}`);
  }

  // ─── Board ─────────────────────────────────────────────────────────────

  private buildBoard(id: string): void {
    const frame = this.add.graphics();
    frame.fillStyle(C.shadow, 0.16);
    frame.fillRoundedRect(BX - 8, BY - 3, BW + 16, BH + 16, 16);
    frame.fillStyle(C.white, 1);
    frame.fillRoundedRect(BX - 8, BY - 8, BW + 16, BH + 16, 16);

    const ghost = this.texture('jg-ghost', ghostCanvas(this.source(id), this.cut, TEX, GHOST));
    this.add.image(BX, BY, ghost).setOrigin(0).setDisplaySize(BW, BH);

    this.full = this.add.image(BX, BY, fullKey(id)).setOrigin(0).setDisplaySize(BW, BH)
      .setDepth(D_DONE).setAlpha(0);

    const tray = this.add.graphics();
    tray.fillStyle(C.white, 0.5);
    tray.fillRoundedRect(TX, TY, TW, TH, 24);
    tray.lineStyle(2, C.white, 0.9);
    tray.strokeRoundedRect(TX, TY, TW, TH, 24);
  }

  private peek(): void {
    if (this.busy) return;
    this.touch();
    playTone(700, 0.1, 'sine', 0.08);
    this.tweens.killTweensOf(this.full);
    this.tweens.add({
      targets: this.full, alpha: 1, duration: 200,
      hold: 1400, yoyo: true, ease: 'Sine.InOut',
    });
  }

  // ─── Pieces ────────────────────────────────────────────────────────────

  private buildPieces(id: string): void {
    const { cols, rows, pw, ph, s, pad } = this.cut;
    const img = this.source(id);
    // Tray cells: same grid as the puzzle, pieces dealt into them at random.
    const cw = TW / cols, ch = TH / rows;
    const rest = Math.min(1, (cw * 0.94) / (pw + s * 0.3), (ch * 0.94) / (ph + s * 0.3));
    const cells = shuffle(Array.from({ length: cols * rows }, (_, i) => i));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = cells[r * cols + c];
        const hx = TX + (cell % cols + 0.5) * cw + Phaser.Math.Between(-4, 4);
        const hy = TY + (Math.floor(cell / cols) + 0.5) * ch + Phaser.Math.Between(-4, 4);
        const key = this.texture(`jg-piece-${r}-${c}`, pieceCanvas(img, this.cut, r, c, TEX));
        const sprite = this.add.image(hx, hy, key).setScale(rest / TEX).setDepth(D_LOOSE);
        // Grab by the piece body (a little generous), not the empty margin.
        const grab = new Phaser.Geom.Rectangle((pad - 5) * TEX, (pad - 5) * TEX, (pw + 10) * TEX, (ph + 10) * TEX);
        sprite.setInteractive({ hitArea: grab, hitAreaCallback: Phaser.Geom.Rectangle.Contains, draggable: true, cursor: 'grab' });
        const piece: Piece = {
          img: sprite, r, c, hx, hy, rest, placed: false, misses: 0,
          sx: BX + (c + 0.5) * pw, sy: BY + (r + 0.5) * ph,
        };
        this.pieces.push(piece);
        this.wire(piece);
        sprite.setAlpha(0);
        this.tweens.add({
          targets: sprite, alpha: 1, scale: { from: (rest / TEX) * 0.6, to: rest / TEX },
          duration: 260, delay: 80 + cell * (360 / (cols * rows)), ease: 'Back.Out',
        });
      }
    }
    this.renderCount();
  }

  private wire(p: Piece): void {
    const img = p.img;
    img.on('dragstart', () => {
      if (this.busy || p.placed) return;
      this.touch();
      this.tweens.killTweensOf(img);
      img.setAngle(0).setAlpha(1).setDepth(D_DRAG);
      this.tweens.add({ targets: img, scale: 1.04 / TEX, duration: 110, ease: 'Sine.Out' });
      playTone(480, 0.08, 'sine', 0.08);
    });
    img.on('drag', (_p: Phaser.Input.Pointer, x: number, y: number) => {
      if (this.busy || p.placed) return;
      img.setPosition(Phaser.Math.Clamp(x, 10, W - 10), Phaser.Math.Clamp(y, 70, H - 10));
    });
    img.on('dragend', () => {
      if (this.busy || p.placed) return;
      this.touch();
      // Forgiving for small hands: the fewer the pieces, the wider the catch.
      const reach = Math.max(26, this.cut.s * 0.45);
      if (Math.hypot(img.x - p.sx, img.y - p.sy) <= reach) this.place(p);
      else if (img.y < TY - 12) this.miss(p);
      else this.rest(p, Phaser.Math.Clamp(img.x, TX + 24, TX + TW - 24), Phaser.Math.Clamp(img.y, TY + 24, TY + TH - 24));
    });
  }

  /** Settle a loose piece in the tray at (x, y). */
  private rest(p: Piece, x: number, y: number): void {
    p.hx = x; p.hy = y;
    p.img.setDepth(++this.topDepth);
    this.tweens.add({ targets: p.img, x, y, scale: p.rest / TEX, duration: 180, ease: 'Sine.Out' });
  }

  /** Dropped on the board in the wrong place: it glides back to the tray. */
  private miss(p: Piece): void {
    p.misses++;
    sounds.noMatch();
    this.tweens.add({
      targets: p.img, x: p.img.x + 7, duration: 55, yoyo: true, repeat: 2,
      onComplete: () => {
        this.rest(p, p.hx, p.hy);
        // Twice wrong: show where this one goes.
        if (p.misses >= 2) this.showSpot(p);
      },
    });
    if (p.misses === 1) say('Not there. Try again!');
    else say('Look, it goes here!');
  }

  private place(p: Piece): void {
    p.placed = true;
    this.placed++;
    p.img.disableInteractive();
    this.hideSpot();
    this.renderCount();
    this.tweens.add({
      targets: p.img, x: p.sx, y: p.sy, scale: 1 / TEX, duration: 140, ease: 'Sine.Out',
      onComplete: () => {
        p.img.setDepth(D_PLACED);
        this.tweens.add({ targets: p.img, scale: { from: 1.07 / TEX, to: 1 / TEX }, duration: 220, ease: 'Back.Out' });
        this.sparkles(p.sx, p.sy);
      },
    });

    const total = this.pieces.length;
    if (this.placed === total) { this.complete(); return; }
    sounds.correct();
    // Not after every piece: with 24 of them the praise would never stop.
    if (total <= 6 || this.placed % 3 === 0) say(CHEERS[Phaser.Math.Between(0, CHEERS.length - 1)]);
  }

  private complete(): void {
    this.busy = true;
    this.idleTimer?.remove();
    sounds.streak();
    const pic = PICTURES[this.picture];
    say(`You made ${pic.spoken}!`);

    // The seams melt away and the whole picture shows.
    this.tweens.killTweensOf(this.full);
    this.tweens.add({ targets: this.full, alpha: 1, duration: 600, delay: 350, ease: 'Sine.InOut' });
    this.time.delayedCall(500, () => {
      for (let i = 0; i < 6; i++) {
        this.time.delayedCall(i * 110, () =>
          this.sparkles(BX + Phaser.Math.Between(30, BW - 30), BY + Phaser.Math.Between(30, BH - 30)));
      }
    });

    const save = loadSave();
    save.picture = this.picture;
    save.size = this.size;
    save.done[this.picture] = Math.max(save.done[this.picture] ?? 0, this.pieces.length);
    storeSave(save);

    this.time.delayedCall(2600, () => this.endGame());
  }

  private endGame(): void {
    sounds.end();
    launchConfetti(this, CONFETTI_EMOJIS);
    say('You did it, Aya!', false);
    const total = this.pieces.length;
    const firstTry = this.pieces.filter(p => p.misses === 0).length;
    const ratio = firstTry / total;
    const stars = ratio >= 0.8 ? 3 : ratio >= 0.5 ? 2 : 1;
    this.endOverlay.show({
      emoji: stars === 3 ? '🎉' : '🌟',
      title: stars === 3 ? 'Puzzle star!' : 'All done!',
      subtitle: `You finished the ${total}-piece puzzle, Aya! 💖`,
      score: { value: `${firstTry}/${total}`, label: 'First-Try Pieces' },
      stars: { earned: stars, total: 3 },
    });
  }

  // ─── Hints & effects ───────────────────────────────────────────────────

  private touch(): void {
    this.hideSpot();
    this.armIdleHint();
  }

  /** After a pause one loose piece wiggles and its place on the board glows. */
  private armIdleHint(delay = 9000): void {
    this.idleTimer?.remove();
    this.idleTimer = this.time.delayedCall(delay, () => {
      const loose = this.pieces.filter(p => !p.placed);
      if (this.busy || !loose.length) return;
      const p = loose[Phaser.Math.Between(0, loose.length - 1)];
      p.img.setDepth(++this.topDepth);
      this.tweens.add({ targets: p.img, angle: { from: -7, to: 7 }, duration: 130, yoyo: true, repeat: 5, onComplete: () => p.img.setAngle(0) });
      this.showSpot(p);
      this.armIdleHint(12000);
    });
  }

  private showSpot(p: Piece): void {
    this.hideSpot();
    if (p.placed) return;
    const key = this.texture('jg-glow', glowCanvas(this.cut, p.r, p.c, TEX, '#f06292'));
    this.glow = this.add.image(p.sx, p.sy, key).setScale(1 / TEX).setDepth(D_PLACED + 1).setAlpha(0);
    this.tweens.add({ targets: this.glow, alpha: 0.55, duration: 420, yoyo: true, repeat: 3, ease: 'Sine.InOut', onComplete: () => this.hideSpot() });
  }

  private hideSpot(): void {
    if (!this.glow) return;
    this.tweens.killTweensOf(this.glow);
    this.glow.destroy();
    this.glow = undefined;
  }

  private sparkles(x: number, y: number): void {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6 + Math.random() * 0.6;
      const star = this.add.text(x, y, '✨', { fontSize: '18px' }).setOrigin(0.5).setDepth(D_DRAG + 1);
      this.tweens.add({
        targets: star, x: x + Math.cos(a) * 46, y: y + Math.sin(a) * 46, alpha: 0, scale: 0.5,
        duration: 520, ease: 'Sine.Out', onComplete: () => star.destroy(),
      });
    }
  }
}
