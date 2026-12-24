// What fills the empty sides of somebody's picture: its own colours, dark and out of focus.
//
// Not the picture itself a second time, blurred by the browser: that is done again for every frame, over the whole tile,
// and an old laptop pays for it all lesson long with its fan and its battery. A few dots of the picture are enough, a few
// times a second, each step a little nearer to what is seen now; spread out by doubling them, they have no edges.

import { useEffect, useRef } from 'preact/hooks';

const W = 16;
const H = 9;
const EVERY_MS = 250;
/** how much of the new picture each step takes */
const NEW = 0.45;
/** how dark (0: as it is; 1: black) */
const DARK = 0.55;

const canvas = (k: number): CanvasRenderingContext2D | null => {
  const c = document.createElement('canvas');
  c.width = W * k;
  c.height = H * k;
  return c.getContext('2d', { alpha: false });
};

/** Behind the picture (`<video>`) of the same tile. */
export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const shown = ref.current!;
    const [dots, ...steps] = [canvas(1), canvas(2), canvas(4), shown.getContext('2d', { alpha: false })];
    if (!dots) return;
    let begun = false;
    const draw = () => {
      const video = shown.parentElement?.querySelector('video');
      if (!video?.videoWidth || document.hidden) return;
      dots.globalAlpha = begun ? NEW : 1;
      begun = true;
      dots.drawImage(video, 0, 0, W, H);
      let from = dots.canvas;
      for (const g of steps) {
        if (!g) return;
        g.drawImage(from, 0, 0, g.canvas.width, g.canvas.height);
        from = g.canvas;
      }
      const g = steps[steps.length - 1]!;
      g.fillStyle = `rgb(0 0 0 / ${DARK})`;
      g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    };
    draw();
    const timer = setInterval(draw, EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return <canvas ref={ref} class="backdrop" width={W * 8} height={H * 8} aria-hidden="true" />;
}
