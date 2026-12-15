import { useEffect, useRef } from 'react';
import type { Participant, WinnerRecord } from '../types/luckyDraw';

const colors = ['#2674ff', '#ff951d', '#12c9ad', '#f74393', '#ffd433', '#9555ff'];
export const ballColor = (n: number) => colors[((n % colors.length) + colors.length) % colors.length];
export const digits = (n: number) => String(n).padStart(3, '0');

type Ball = {
  id: string;
  number: number;
  name: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  entering: boolean;
  phase: number;
  prevX?: number;
  prevY?: number;
  prevZ?: number;
};

// Render a high-resolution, front-facing name decal on each shaded ball.
function sprite(n: number, name: string) {
  const image = document.createElement('canvas');
  image.width = image.height = 256;
  const c = image.getContext('2d')!;
  c.scale(2, 2);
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
  c.arc(64, 65, 43, 0, Math.PI * 2);
  c.fill();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const label = name.trim() || digits(n);
  const font = '"Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
  let size = 30;
  c.font = `900 ${size}px ${font}`;
  while (size > 12 && c.measureText(label).width > 76) {
    c.font = `900 ${--size}px ${font}`;
  }
  c.fillStyle = '#08172f';
  c.fillText(label, 64, 59, 76);
  c.font = `700 13px ${font}`;
  c.fillStyle = '#52637a';
  c.fillText(digits(n), 64, 84, 54);
  return image;
}

// The parent supplies a server-confirmed winner; physics never selects a winner.
export type LottoEjection = { winner: WinnerRecord; index: number; durationMs?: number };
type Props = {
  people: Participant[];
  spinning: boolean;
  ejecting?: LottoEjection | null;
  onEjectComplete?: (index: number) => void;
};
type Flight = {
  key: string;
  start: number;
  x: number;
  y: number;
  diameter: number;
  image: HTMLCanvasElement;
  notified: boolean;
};
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const radiusFor = (count: number) => Math.min(0.165, 0.68 / Math.cbrt(Math.max(1, count)));
const flightKey = (e: LottoEjection) => `${e.winner.roundId}:${e.index}`;
function project(b: Ball, r: number) {
  const scale = 407 / (1 - b.z * 0.07);
  return { x: (500 + b.x * scale) / 1000, y: (470 + b.y * scale) / 1000, diameter: 2 * r * scale / 1000 };
}
// Eight rotating walls, with contact friction. Gravity stays fixed in world space.
const SIDES = 8;
const APOTHEM = Math.cos(Math.PI / SIDES);
function keepInside(b: Ball, r: number, angle: number, omega: number) {
  for (let i = 0; i < SIDES; i++) {
    const theta = angle + (i + 0.5) * Math.PI * 2 / SIDES;
    const nx = Math.cos(theta), ny = Math.sin(theta);
    const excess = b.x * nx + b.y * ny - (APOTHEM - r);
    if (excess <= 0) continue;
    b.x -= excess * nx; b.y -= excess * ny;
    const wx = -omega * b.y, wy = omega * b.x;
    const vn = (b.vx - wx) * nx + (b.vy - wy) * ny;
    if (vn > 0) { b.vx -= 1.10 * vn * nx; b.vy -= 1.10 * vn * ny; }
    const vt = (b.vx - wx) * -ny + (b.vy - wy) * nx;
    b.vx += vt * ny * 0.18; b.vy -= vt * nx * 0.18;
  }
  const depth = Math.max(0.12, 0.46 - r);
  if (Math.abs(b.z) > depth) {
    b.z = Math.sign(b.z) * depth;
    if (b.vz * b.z > 0) b.vz *= -0.12;
  }
}
function drumPath(c: CanvasRenderingContext2D, angle: number, radius: number, cx = 500, cy = 470) {
  c.beginPath();
  for (let i = 0; i < SIDES; i++) {
    const a = angle + i * Math.PI * 2 / SIDES;
    const x = cx + radius * Math.cos(a), y = cy + radius * Math.sin(a);
    if (i === 0) c.moveTo(x,y); else c.lineTo(x,y);
  }
  c.closePath();
}
// Short internal lifting ribs carry balls upward before gravity lets them roll off.
function liftRibs(b: Ball, r: number, angle: number, omega: number) {
  for (let i = 0; i < 4; i++) {
    const a = angle + (i + 0.5) * Math.PI / 2;
    const ux = Math.cos(a), uy = Math.sin(a);
    const along = clamp(b.x * ux + b.y * uy, 0.69, 0.91);
    const dx = b.x - along * ux, dy = b.y - along * uy;
    const d = Math.hypot(dx,dy), limit = r + 0.024;
    if (d >= limit) continue;
    const nx = d > 1e-6 ? dx/d : -uy, ny = d > 1e-6 ? dy/d : ux;
    b.x += nx*(limit-d); b.y += ny*(limit-d);
    const vn = (b.vx + omega*along*uy)*nx + (b.vy - omega*along*ux)*ny;
    if (vn < 0) { b.vx -= 1.08*vn*nx; b.vy -= 1.08*vn*ny; }
  }
}

export default function LottoGlobe({ people, spinning, ejecting = null, onEjectComplete }: Props) {
  const globe = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const balls = useRef<Ball[]>([]);
  const sprites = useRef(new Map<string, { label: string; image: HTMLCanvasElement }>());
  const active = useRef(spinning);
  const command = useRef<LottoEjection | null>(ejecting);
  const callback = useRef(onEjectComplete);
  const flight = useRef<Flight | null>(null);
  useEffect(() => { active.current = spinning; }, [spinning]);
  useEffect(() => { callback.current = onEjectComplete; }, [onEjectComplete]);
  useEffect(() => { command.current = ejecting; }, [ejecting]);
  useEffect(() => {
    const old = new Map(balls.current.map(b => [b.id, b]));
    const ids = new Set(people.map(p => p.id));
    const selected = command.current?.winner.participantId;
    if (selected) ids.add(selected);
    for (const id of sprites.current.keys()) if (!ids.has(id)) sprites.current.delete(id);
    const next = people.map(({ id, number, name }) => {
      const label = `${number}:${name}`;
      if (sprites.current.get(id)?.label !== label) sprites.current.set(id, { label, image: sprite(number, name) });
      const existing = old.get(id);
      if (existing) return { ...existing, number, name };
      const jitter = () => Math.random() - 0.5;
      return { id, number, name, entering: false, x: jitter(), y: jitter() * 0.7 + 0.15, z: jitter(), vx: jitter(), vy: 0, vz: jitter(), phase: Math.random() * Math.PI * 2 };
    });
    if (selected && !next.some(b => b.id === selected)) {
      const existing = old.get(selected);
      if (existing) next.push(existing);
    }
    balls.current = next;
  }, [people, ejecting]);

  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    const o = overlay.current?.getContext('2d');
    if (!c || !o) return;
    let frame = 0, last = performance.now(), accumulator = 0;
    let angle = Math.PI / 8, omega = 0, previousAngle = angle;
    const step = 1 / 120;
    function animate(now: number) {
      if (!c || !o) return;
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      const spin = active.current;
      const e = command.current;
      const all = balls.current;
      const r = radiusFor(all.length);
      if (!e) flight.current = null;
      else if (flight.current?.key !== flightKey(e)) {
        const b = all.find(x => x.id === e.winner.participantId);
        const blend = clamp(accumulator / step, 0, 1);
        const pos = b ? project({ ...b, x: mix(b.prevX ?? b.x,b.x,blend), y: mix(b.prevY ?? b.y,b.y,blend), z: mix(b.prevZ ?? b.z,b.z,blend) }, r) : { x: 0.5, y: 0.8, diameter: 2 * r * 0.478 };
        flight.current = { key: flightKey(e), start: now, ...pos, image: sprites.current.get(e.winner.participantId)?.image ?? sprite(e.winner.participantNumber, e.winner.name), notified: false };
      }
      const list = all.filter(b => b.id !== e?.winner.participantId);
      accumulator += dt;
      while (accumulator >= step) {
        accumulator -= step;
        const target = spin ? (e ? 0.30 : 1.65) : 0;
        const response = target > omega ? 2.1 : 2.8;
        omega += (target - omega) * (1 - Math.exp(-step * response));
        previousAngle = angle;
        angle += omega * step;
        for (const b of list) {
          b.prevX = b.x; b.prevY = b.y; b.prevZ = b.z;
          b.vy += 5.8 * step;
          const drag = Math.exp(-step * (spin ? 1.0 : 3.0));
          const speed = Math.hypot(b.vx, b.vy, b.vz);
          const f = Math.min(drag, 2.65 / Math.max(0.001, speed));
          b.x += (b.vx *= f) * step; b.y += (b.vy *= f) * step; b.z += (b.vz *= f) * step;
          liftRibs(b, r, angle, omega);
          keepInside(b, r, angle, omega);
        }
        // Two local collision passes avoid visible overlap and improve resting piles.
        for (let pass = 0; pass < 2; pass++) {
          const grid = new Map<number, Ball[]>();
          for (const b of list) {
            const cell = Math.floor(b.x / (2*r)) + 256*Math.floor(b.y / (2*r)) + 65536*Math.floor(b.z / (2*r));
            for (let i=-1; i<=1; i++) for (let j=-1; j<=1; j++) for (let k=-1; k<=1; k++) {
              const group = grid.get(cell+i+j*256+k*65536);
              if (!group) continue;
              for (const a of group) {
                let x=b.x-a.x, y=b.y-a.y, z=b.z-a.z;
                let d=Math.hypot(x,y,z);
                if (d>=2*r) continue;
                if (d<0.00001) { x=1; y=0; z=0; d=0.00001; } else { x/=d; y/=d; z/=d; }
                const gap=Math.max(0,2*r-d-0.0015)*0.40;
                b.x+=gap*x; b.y+=gap*y; b.z+=gap*z;
                a.x-=gap*x; a.y-=gap*y; a.z-=gap*z;
                const relative=(b.vx-a.vx)*x+(b.vy-a.vy)*y+(b.vz-a.vz)*z;
                if (relative<0) {
                  const impulse=-relative*(spin ? 0.56 : 0.50);
                  b.vx+=impulse*x; b.vy+=impulse*y; b.vz+=impulse*z;
                  a.vx-=impulse*x; a.vy-=impulse*y; a.vz-=impulse*z;
                }
              }
            }
            if (!grid.has(cell)) grid.set(cell, []);
            grid.get(cell)!.push(b);
          }
          for (const b of list) keepInside(b,r,angle,omega);
        }
      }
      const alpha = clamp(accumulator / step, 0, 1);
      const displayAngle = mix(previousAngle, angle, alpha);
      c.clearRect(0,0,1000,1000);
      // Rear rim and translucent drum body. The polygon and ribs rotate together.
      drumPath(c, displayAngle, 411, 500, 448);
      c.fillStyle = '#10284c'; c.fill(); c.strokeStyle = '#699bc7'; c.lineWidth = 13; c.stroke();
      drumPath(c, displayAngle, 408);
      const glass = c.createRadialGradient(365,280,30,500,470,450);
      glass.addColorStop(0,'#234e78'); glass.addColorStop(0.78,'#102847'); glass.addColorStop(1,'#08162e');
      c.fillStyle = glass; c.fill();
      c.save(); c.clip();
      for (let i=0;i<4;i++) {
        const a=displayAngle+(i+0.5)*Math.PI/2;
        c.beginPath(); c.moveTo(500+Math.cos(a)*281,470+Math.sin(a)*281);
        c.lineTo(500+Math.cos(a)*375,470+Math.sin(a)*375);
        c.strokeStyle='#a9dcff99'; c.lineWidth=15; c.lineCap='round'; c.stroke();
      }
      for (const b of [...list].sort((a,b)=>a.z-b.z)) {
        const image=sprites.current.get(b.id)?.image;
        if (!image) continue;
        const pos=project({ ...b, x: mix(b.prevX ?? b.x,b.x,alpha), y: mix(b.prevY ?? b.y,b.y,alpha), z: mix(b.prevZ ?? b.z,b.z,alpha) },r);
        const size=pos.diameter*1000;
        c.globalAlpha=clamp(0.91+b.z*0.09,0.8,1);
        c.drawImage(image,pos.x*1000-size/2,pos.y*1000-size/2,size,size);
      }
      c.globalAlpha=1; c.restore();
      drumPath(c,displayAngle,408);
      c.lineWidth=15; c.strokeStyle='#b8e7ff'; c.stroke();
      c.lineWidth=4; c.strokeStyle='#327ec1'; c.stroke();
      for (let i=0;i<SIDES;i++) {
        const a=displayAngle+i*Math.PI*2/SIDES;
        c.beginPath(); c.arc(500+408*Math.cos(a),470+408*Math.sin(a),8,0,Math.PI*2);
        c.fillStyle='#e5f7ff'; c.fill();
      }
      // A separate transparent overlay follows the real rendered ball into the actual slot.
      const layer=overlay.current;
      const rect=globe.current?.getBoundingClientRect();
      if (layer) {
        const dpr=Math.min(2,window.devicePixelRatio||1);
        const w=Math.round(window.innerWidth*dpr), h=Math.round(window.innerHeight*dpr);
        if (layer.width!==w || layer.height!==h) { layer.width=w; layer.height=h; }
        o.setTransform(dpr,0,0,dpr,0,0);
        o.clearRect(0,0,window.innerWidth,window.innerHeight);
        const f=flight.current;
        if (e && f && rect) {
          const tray=globe.current?.closest('article')?.querySelector('.tray');
          const slot=tray?.children.item(e.index)?.getBoundingClientRect();
          const duration=Math.max(400,e.durationMs??1000);
          const u=clamp((now-f.start)/duration,0,1);
          const sx=rect.left+f.x*rect.width, sy=rect.top+f.y*rect.height;
          const gateX=rect.left+rect.width/2, gateY=rect.top+rect.height*0.86;
          const tx=slot ? slot.left+slot.width/2 : gateX;
          const ty=slot ? slot.top+slot.height/2 : rect.bottom+rect.height*0.17;
          const startSize=f.diameter*rect.width;
          const endSize=slot?.width||startSize;
          // Match the gate mouth, then its lower lip, then the real tray slot.
          const lipY = Math.max(gateY, Math.min(rect.top + rect.height * 0.97, ty - endSize * 0.25));
          let x:number,y:number,size:number;
          if (u < 0.46) {
            const v = smooth(u / 0.46);
            x = mix(sx, gateX, v);
            y = mix(sy, gateY, v);
            size = mix(startSize, Math.min(endSize, rect.width * 0.15), v);
          } else if (u < 0.72) {
            const v = smooth((u - 0.46) / 0.26);
            x = gateX; y = mix(gateY, lipY, v);
            size = mix(Math.min(endSize, rect.width * 0.15), endSize, v);
          } else {
            const v = smooth((u - 0.72) / 0.28);
            x = mix(gateX, tx, v); y = mix(lipY, ty, v);
            size = endSize;
          }
          o.drawImage(f.image,x-size/2,y-size/2,size,size);
          if(u>=1 && !f.notified) { f.notified=true; callback.current?.(e.index); }
        }
      }
      frame=requestAnimationFrame(animate);
    }
    frame=requestAnimationFrame(animate);
    return ()=>cancelAnimationFrame(frame);
  }, []);
  return (
    <>
      <div className="globe lottoDrum" ref={globe} data-ejecting={ejecting ? 'true' : 'false'}>
        <i className="lottoBottomGate" aria-hidden="true"  />
        <canvas ref={canvas} width="1000" height="1000" />
        <b />
      </div>
      <canvas ref={overlay} aria-hidden="true" style={{ position:'fixed', inset:0, width:'100vw', height:'100vh', zIndex:5, pointerEvents:'none' }} />
    </>
  );
}
