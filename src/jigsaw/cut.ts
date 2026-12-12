/**
 * Jigsaw geometry and piece rendering (plain 2D canvas, no Phaser).
 *
 * A cut is a grid of cells whose shared edges each carry one knob pointing
 * one way or the other. Every piece is drawn to its own canvas (the picture
 * clipped to the piece outline), and the board gets a "ghost": the picture
 * in very faint grey with the piece outlines on top, as the guide.
 */
export interface Cut {
  cols: number; rows: number;
  /** Board size and piece body size, in game units. */
  bw: number; bh: number; pw: number; ph: number;
  /** Knob unit (the smaller piece side) and the margin a knob can stick out. */
  s: number; pad: number;
  /** h[r][c]: knob on the edge above cell (r,c): +1 points down, -1 up, 0 flat. */
  h: number[][];
  /** v[r][c]: knob on the edge left of cell (r,c): +1 points right, -1 left, 0 flat. */
  v: number[][];
}

const TAB = 0.1; // knob neck half-width, as a share of `s`; the knob is 3x this tall

export function makeCut(cols: number, rows: number, bw: number, bh: number): Cut {
  const pw = bw / cols, ph = bh / rows, s = Math.min(pw, ph);
  const dir = (): number => (Math.random() < 0.5 ? 1 : -1);
  const h = Array.from({ length: rows + 1 }, (_, r) =>
    Array.from({ length: cols }, () => (r === 0 || r === rows ? 0 : dir())));
  const v = Array.from({ length: rows }, () =>
    Array.from({ length: cols + 1 }, (_, c) => (c === 0 || c === cols ? 0 : dir())));
  return { cols, rows, bw, bh, pw, ph, s, pad: Math.ceil(s * TAB * 3) + 10, h, v };
}

type Ctx = CanvasRenderingContext2D;

/** One side from a to b, with a knob towards (nx, ny), or straight if that is 0. */
function edge(ctx: Ctx, ax: number, ay: number, bx: number, by: number, nx: number, ny: number, s: number): void {
  if (!nx && !ny) { ctx.lineTo(bx, by); return; }
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len, uy = (by - ay) / len;
  // l runs along the side (0.5 = its middle), w sticks out; both in units of s.
  const p = (l: number, w: number): [number, number] => {
    const along = len / 2 + (l - 0.5) * s;
    return [ax + ux * along + nx * w * s, ay + uy * along + ny * w * s];
  };
  const t = TAB;
  ctx.bezierCurveTo(...p(0.2, 0), ...p(0.5, -t), ...p(0.5 - t, t));
  ctx.bezierCurveTo(...p(0.5 - 2 * t, 3 * t), ...p(0.5 + 2 * t, 3 * t), ...p(0.5 + t, t));
  ctx.bezierCurveTo(...p(0.5, -t), ...p(0.8, 0), bx, by);
}

/** Outline of piece (r,c) with its body's top-left corner at (ox, oy). */
export function tracePiece(ctx: Ctx, cut: Cut, r: number, c: number, ox: number, oy: number): void {
  const { pw, ph, s } = cut;
  const x1 = ox + pw, y1 = oy + ph;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  edge(ctx, ox, oy, x1, oy, 0, cut.h[r][c], s);
  edge(ctx, x1, oy, x1, y1, cut.v[r][c + 1], 0, s);
  edge(ctx, x1, y1, ox, y1, 0, cut.h[r + 1][c], s);
  edge(ctx, ox, y1, ox, oy, cut.v[r][c], 0, s);
  ctx.closePath();
}

function canvas(w: number, h: number): { el: HTMLCanvasElement; ctx: Ctx } {
  const el = document.createElement('canvas');
  el.width = Math.round(w);
  el.height = Math.round(h);
  return { el, ctx: el.getContext('2d')! };
}

/**
 * Piece (r,c) cut out of the picture, with a soft shadow and a light rim.
 * The canvas is the piece body plus `cut.pad` on every side, `scale` pixels
 * per game unit.
 */
export function pieceCanvas(img: CanvasImageSource, cut: Cut, r: number, c: number, scale: number): HTMLCanvasElement {
  const { pw, ph, pad, bw, bh } = cut;
  const { el, ctx } = canvas((pw + pad * 2) * scale, (ph + pad * 2) * scale);
  ctx.scale(scale, scale);

  ctx.save();
  tracePiece(ctx, cut, r, c, pad, pad);
  ctx.shadowColor = 'rgba(74, 20, 100, 0.38)';
  ctx.shadowBlur = 5 * scale;
  ctx.shadowOffsetY = 2 * scale;
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();

  ctx.save();
  tracePiece(ctx, cut, r, c, pad, pad);
  ctx.clip();
  ctx.drawImage(img, pad - c * pw, pad - r * ph, bw, bh);
  ctx.restore();

  tracePiece(ctx, cut, r, c, pad, pad);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  ctx.stroke();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(74, 20, 100, 0.4)';
  ctx.stroke();
  return el;
}

/** A plain coloured piece shape, used as the "it goes here" glow. */
export function glowCanvas(cut: Cut, r: number, c: number, scale: number, fill: string): HTMLCanvasElement {
  const { pw, ph, pad } = cut;
  const { el, ctx } = canvas((pw + pad * 2) * scale, (ph + pad * 2) * scale);
  ctx.scale(scale, scale);
  tracePiece(ctx, cut, r, c, pad, pad);
  ctx.fillStyle = fill;
  ctx.fill();
  return el;
}

/**
 * The guide on the board: the picture in grey, washed out to `strength`
 * (0 = blank, 1 = full grey), with every piece outline drawn on top.
 */
export function ghostCanvas(img: CanvasImageSource, cut: Cut, scale: number, strength: number): HTMLCanvasElement {
  const { bw, bh } = cut;
  const { el, ctx } = canvas(bw * scale, bh * scale);
  ctx.drawImage(img, 0, 0, el.width, el.height);
  const data = ctx.getImageData(0, 0, el.width, el.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const g = 255 - (255 - lum) * strength;
    px[i] = px[i + 1] = px[i + 2] = g;
  }
  ctx.putImageData(data, 0, 0);

  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(156, 77, 204, 0.5)';
  for (let r = 0; r < cut.rows; r++) {
    for (let c = 0; c < cut.cols; c++) {
      tracePiece(ctx, cut, r, c, c * cut.pw, r * cut.ph);
      ctx.stroke();
    }
  }
  return el;
}

/** The picture with rounded corners (title-screen thumbnails). */
export function roundedCanvas(img: CanvasImageSource, w: number, h: number, radius: number, scale: number): HTMLCanvasElement {
  const { el, ctx } = canvas(w * scale, h * scale);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, radius);
  ctx.clip();
  ctx.drawImage(img, 0, 0, w, h);
  return el;
}
