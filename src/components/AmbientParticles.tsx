import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
}

export function AmbientParticles() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const count = prefersReduced ? 18 : 36;
    const particles: Particle[] = Array.from({ length: count }, (_, i) => ({
      x: ((i * 197) % Math.max(1, width)),
      y: ((i * 113) % Math.max(1, height)),
      vx: ((i % 5) - 2) * 0.08,
      vy: -0.12 - (i % 4) * 0.06,
      radius: 1 + (i % 3) * 0.65,
      alpha: 0.16 + (i % 5) * 0.07,
    }));

    let lastDraw = 0;
    const drawFrame = (now = 0) => {
      if (!prefersReduced && lastDraw !== 0 && now - lastDraw < 42) {
        rafId = window.requestAnimationFrame(drawFrame);
        return;
      }
      lastDraw = now;
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        if (!prefersReduced) {
          p.x += p.vx * 1.5;
          p.y += p.vy * 1.5;
          if (p.y < -10) p.y = height + 10;
          if (p.x < -10) p.x = width + 10;
          if (p.x > width + 10) p.x = -10;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(183, 229, 255, ${p.alpha})`;
        ctx.fill();
      }
      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawFrame(0);

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
    />
  );
}
