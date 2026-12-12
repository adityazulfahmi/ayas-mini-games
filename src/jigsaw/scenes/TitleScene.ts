import Phaser from 'phaser';
import { drawBg, primaryBtn } from '@shared/phaserUtils';
import { C, T, F } from '@shared/theme';
import { getCtx, playTone } from '@shared/audio';
import { PICTURES, SIZES, loadSave, storeSave, thumbKey, thumbUrl, type Save } from '../data';
import { roundedCanvas } from '../cut';
import { say } from '../speech';

const COLS = 3, TH_W = 118, TH_H = 88, GAP = 10, GRID_Y = 126;
const CHIP_W = 64, CHIP_H = 52, CHIP_GAP = 10, CHIP_Y = 584;

interface Thumb { c: Phaser.GameObjects.Container; ring: Phaser.GameObjects.Graphics }
interface Chip { c: Phaser.GameObjects.Container; bg: Phaser.GameObjects.Graphics; txt: Phaser.GameObjects.Text }

export class TitleScene extends Phaser.Scene {
  private thumbs: Thumb[] = [];
  private chips: Chip[] = [];
  private hint!: Phaser.GameObjects.Text;
  private save!: Save;

  constructor() { super('TitleScene'); }

  preload(): void {
    PICTURES.forEach(p => {
      if (!this.textures.exists(thumbKey(p.id))) this.load.image(thumbKey(p.id), thumbUrl(p.id));
    });
  }

  create(): void {
    const { width: W, height: H } = this.scale;
    this.thumbs = [];
    this.chips = [];
    this.save = loadSave();
    this.save.picture = this.surprise(this.save.picture);
    storeSave(this.save);
    drawBg(this);

    this.add.text(W / 2, 54, 'Jigsaw', {
      fontFamily: F.head, fontSize: '46px', color: T.main,
      shadow: { offsetX: 2, offsetY: 3, color: '#f8bbd0', fill: true },
    }).setOrigin(0.5);
    this.add.text(W / 2, 98, 'Pick a picture and put it together 🧩', {
      fontFamily: F.body, fontSize: '15px', color: T.sub, fontStyle: 'bold',
    }).setOrigin(0.5);

    const x0 = (W - (COLS * TH_W + (COLS - 1) * GAP)) / 2 + TH_W / 2;
    PICTURES.forEach((_, i) => {
      const x = x0 + (i % COLS) * (TH_W + GAP);
      const y = GRID_Y + TH_H / 2 + Math.floor(i / COLS) * (TH_H + GAP);
      this.thumbs.push(this.buildThumb(i, x, y));
    });

    this.add.text(W / 2, 540, 'How many pieces?', {
      fontFamily: F.head, fontSize: '19px', color: T.main,
    }).setOrigin(0.5);
    const cx0 = (W - (SIZES.length * CHIP_W + (SIZES.length - 1) * CHIP_GAP)) / 2 + CHIP_W / 2;
    SIZES.forEach((_, i) => this.chips.push(this.buildChip(i, cx0 + i * (CHIP_W + CHIP_GAP), CHIP_Y)));
    this.hint = this.add.text(W / 2, 630, '', {
      fontFamily: F.body, fontSize: '13px', color: T.sub, fontStyle: 'bold',
    }).setOrigin(0.5);

    this.paint();
    primaryBtn(this, W / 2, H - 76, 340, 70, "Let's Puzzle!", () => this.play());
  }

  /**
   * The picture that is already picked when the title opens: a random one,
   * never the one from last time, and one Aya has not finished yet while
   * there still are some. She can still tap any other picture.
   */
  private surprise(last: number): number {
    const others = PICTURES.map((_, i) => i).filter(i => i !== last);
    const fresh = others.filter(i => this.save.done[i] === 0);
    const pool = fresh.length ? fresh : others;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private play(): void {
    // Unlock audio + speech inside the tap so phones allow them later.
    try { void getCtx().resume(); } catch { /* ignore */ }
    this.scene.start('GameScene', { picture: this.save.picture, size: this.save.size });
  }

  private buildThumb(i: number, x: number, y: number): Thumb {
    const pic = PICTURES[i];
    const key = `jg-round-${pic.id}`;
    if (!this.textures.exists(key) && this.textures.exists(thumbKey(pic.id))) {
      const src = this.textures.get(thumbKey(pic.id)).getSourceImage() as HTMLImageElement;
      this.textures.addCanvas(key, roundedCanvas(src, TH_W, TH_H, 14, 2));
    }

    const shadow = this.add.graphics();
    shadow.fillStyle(C.shadow, 0.18);
    shadow.fillRoundedRect(-TH_W / 2 + 1, -TH_H / 2 + 5, TH_W, TH_H, 14);
    const parts: Phaser.GameObjects.GameObject[] = [shadow];
    if (this.textures.exists(key)) {
      parts.push(this.add.image(0, 0, key).setDisplaySize(TH_W, TH_H));
    } else {
      // Picture file missing: a plain named card, so the game still works.
      const blank = this.add.graphics();
      blank.fillStyle(C.white, 1);
      blank.fillRoundedRect(-TH_W / 2, -TH_H / 2, TH_W, TH_H, 14);
      parts.push(blank, this.add.text(0, 0, pic.name, { fontFamily: F.head, fontSize: '15px', color: T.main }).setOrigin(0.5));
    }
    const ring = this.add.graphics();
    parts.push(ring);
    if (this.save.done[i] > 0) {
      parts.push(this.add.text(TH_W / 2 - 15, -TH_H / 2 + 15, '⭐', { fontSize: '20px' }).setOrigin(0.5));
    }

    const c = this.add.container(x, y, parts);
    c.setSize(TH_W, TH_H).setInteractive({ cursor: 'pointer' });
    c.on('pointerdown', () => this.choosePicture(i));
    return { c, ring };
  }

  private buildChip(i: number, x: number, y: number): Chip {
    const bg = this.add.graphics();
    const txt = this.add.text(0, 0, String(SIZES[i].pieces), { fontFamily: F.head, fontSize: '24px', color: T.main }).setOrigin(0.5);
    const c = this.add.container(x, y, [bg, txt]);
    c.setSize(CHIP_W, CHIP_H).setInteractive({ cursor: 'pointer' });
    c.on('pointerdown', () => this.chooseSize(i));
    return { c, bg, txt };
  }

  /** Tapping a picture picks it; tapping the picked one again starts the game. */
  private choosePicture(i: number): void {
    try { void getCtx().resume(); } catch { /* ignore */ }
    if (i === this.save.picture) { this.play(); return; }
    this.save.picture = i;
    storeSave(this.save);
    playTone(660, 0.1, 'sine', 0.1);
    say(PICTURES[i].name);
    this.paint();
    this.tweens.add({ targets: this.thumbs[i].c, scale: { from: 0.94, to: 1.05 }, duration: 240, ease: 'Back.Out' });
  }

  private chooseSize(i: number): void {
    try { void getCtx().resume(); } catch { /* ignore */ }
    if (i === this.save.size) return;
    this.save.size = i;
    storeSave(this.save);
    playTone(590, 0.1, 'sine', 0.1);
    say(`${SIZES[i].pieces} pieces`);
    this.paint();
    this.tweens.add({ targets: this.chips[i].c, scale: { from: 0.9, to: 1 }, duration: 220, ease: 'Back.Out' });
  }

  private paint(): void {
    this.thumbs.forEach((t, i) => {
      const on = i === this.save.picture;
      t.ring.clear();
      t.ring.lineStyle(on ? 5 : 2, on ? C.pink : C.white, on ? 1 : 0.9);
      t.ring.strokeRoundedRect(-TH_W / 2, -TH_H / 2, TH_W, TH_H, 14);
      this.tweens.killTweensOf(t.c);
      t.c.setScale(on ? 1.05 : 1).setDepth(on ? 2 : 1);
    });
    this.chips.forEach((chip, i) => {
      const on = i === this.save.size;
      chip.bg.clear();
      chip.bg.fillStyle(on ? C.pink : C.white, 1);
      chip.bg.fillRoundedRect(-CHIP_W / 2, -CHIP_H / 2, CHIP_W, CHIP_H, 18);
      chip.bg.lineStyle(2, on ? C.pink : C.lavender, on ? 1 : 0.5);
      chip.bg.strokeRoundedRect(-CHIP_W / 2, -CHIP_H / 2, CHIP_W, CHIP_H, 18);
      chip.txt.setColor(on ? T.white : T.main);
    });
    this.hint.setText(SIZES[this.save.size].hint);
  }
}
