import { useEffect, useRef } from 'react';
import type { Participant } from '../types/luckyDraw';

const colors = ['#2674ff', '#ff951d', '#12c9ad', '#f74393', '#ffd433', '#9555ff'];
export const ballColor = (n: number) => colors[n % colors.length];
export const digits = (n: number) => String(n).padStart(3, '0');

type Ball = {
  id: string;
  number: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  entering: boolean;
};

// Unit sphere, positive z towards the audience. Cache each shaded number decal.
function sprite(n: number) {
  const image = document.createElement('canvas');
  image.width = image.height = 128;
  const c = image.getContext('2d')!;
  const g = c.createRadialGradient(39, 27, 1, 62, 62, 67);
  g.addColorStop(0, 'white');
  g.addColorStop(0.31, ballColor(n));
  g.addColorStop(0.67, ballColor(n));
  g.addColorStop(0.95, '#111538');
  g.addColorStop(1, '#adcfff');
  c.fillStyle = g;
  c.beginPath();
  c.arc(64, 64, 63, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#fff';
  c.beginPath();
  c.arc(64, 65, 36, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#08172f';
  c.font = '900 31px Arial';
  c.textAlign = 'center';
  c.fillText(digits(n), 64, 76, 64);
  return image;
}

export default function LottoGlobe({ people, spinning }: { people: Participant[]; spinning: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const balls = useRef<Ball[]>([]);
  const sprites = useRef(new Map<number, HTMLCanvasElement>());
  const active = useRef(spinning);
  const initialized = useRef(false);
  useEffect(() => {
    active.current = spinning;
  }, [spinning]);
  useEffect(() => {
    const old = new Map(balls.current.map((b) => [b.id, b]));
    let delay = 0;
    balls.current = people.map(({ id, number }) => {
      if (!sprites.current.has(number)) sprites.current.set(number, sprite(number));
      const existing = old.get(id);
      if (existing) return existing;
      const entering = initialized.current;
      const jitter = () => Math.random() - 0.5;
      return {
        id,
        number,
        entering,
        x: entering ? 0 : jitter(),
        z: entering ? 0 : jitter(),
        y: entering ? -1.24 - delay++ * 0.35 : jitter(),
        vx: jitter(),
        vy: 0,
        vz: jitter(),
      };
    });
    if (people.length) initialized.current = true;
  }, [people]);

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!;
    let frame = 0,
      last = performance.now();
    function animate(now: number) {
      const dt = Math.min(0.025, (now - last) / 1000);
      last = now;
      const list = balls.current;
      const r = Math.min(0.155, 0.68 / Math.cbrt(Math.max(1, list.length)));
      const spin = active.current;
      const grid = new Map<number, Ball[]>();
      for (const b of list) {
        if (b.entering) {
          b.y += dt * 1.65;
          if (b.y < -1 + r) continue;
          b.entering = false;
          b.vy = 2;
        }
        if (spin) {
          b.vx += (-b.y * 13 + b.z * 5) * dt;
          b.vy += (b.x * 13 + Math.sin(now * 0.008 + b.number) * 6) * dt;
          b.vz += (-b.x * 5 + Math.cos(now * 0.006 + b.number) * 7) * dt;
        } else b.vy += dt * 3.9;
        const drag = Math.exp(-dt * (spin ? 1.3 : 1.9));
        const f = Math.min(drag, 4 / Math.max(0.001, Math.hypot(b.vx, b.vy, b.vz)));
        b.x += (b.vx *= f) * dt;
        b.y += (b.vy *= f) * dt;
        b.z += (b.vz *= f) * dt;
        // Only test collisions in adjacent cells.
        const cell =
          Math.floor(b.x / (2 * r)) +
          256 * Math.floor(b.y / (2 * r)) +
          65536 * Math.floor(b.z / (2 * r));
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            for (let k = -1; k <= 1; k++) {
              const group = grid.get(cell + i + j * 256 + k * 65536);
              if (!group) continue;
              for (const a of group) {
                let x = b.x - a.x,
                  y = b.y - a.y,
                  z = b.z - a.z;
                const d = Math.sqrt(x * x + y * y + z * z);
                if (!d || d >= 2 * r) continue;
                x /= d;
                y /= d;
                z /= d;
                const gap = r - d / 2;
                b.x += gap * x;
                b.y += gap * y;
                b.z += gap * z;
                a.x -= gap * x;
                a.y -= gap * y;
                a.z -= gap * z;
                const v = Math.min(0, (b.vx - a.vx) * x + (b.vy - a.vy) * y + (b.vz - a.vz) * z) * 0.82;
                b.vx -= v * x;
                b.vy -= v * y;
                b.vz -= v * z;
                a.vx += v * x;
                a.vy += v * y;
                a.vz += v * z;
              }
            }
        if (!grid.has(cell)) grid.set(cell, []);
        grid.get(cell)!.push(b);
      }
      c.clearRect(0, 0, 1000, 1180);
      for (const b of list.sort((a, b) => a.z - b.z)) {
        const len = Math.hypot(b.x, b.y, b.z);
        if (!b.entering && len > 1 - r) {
          const v = (Math.max(0, b.x * b.vx + b.y * b.vy + b.z * b.vz) * 1.69) / (len * len);
          b.vx -= b.x * v;
          b.vy -= b.y * v;
          b.vz -= b.z * v;
          const s = (1 - r) / len;
          b.x *= s;
          b.y *= s;
          b.z *= s;
        }
        const scale = 478 / (1 - b.z * 0.18);
        c.globalAlpha = 0.85 + b.z * 0.14;
        c.drawImage(
          sprites.current.get(b.number)!,
          500 + (b.x - r) * scale,
          680 + (b.y - r) * scale,
          2 * r * scale,
          2 * r * scale,
        );
      }
      frame = requestAnimationFrame(animate);
    }
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="globe">
      <i />
      <canvas ref={canvas} width="1000" height="1180" />
      <b />
    </div>
  );
}
