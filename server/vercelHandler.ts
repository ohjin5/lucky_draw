import type { IncomingMessage, ServerResponse } from 'node:http';
import { apiApp } from './app.js';

export interface VercelRequestLike extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

function getQuerySegments(val: string | string[] | undefined): string[] {
  if (!val) return [];
  const rawList = Array.isArray(val) ? val : [val];
  return rawList
    .flatMap((entry) => String(entry).split('/'))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeVercelUrl(req: VercelRequestLike, forcedPath?: string): void {
  const rawUrl = req.url || '/';
  const qIdx = rawUrl.indexOf('?');
  const rawPathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  const rawSearch = qIdx >= 0 ? rawUrl.slice(qIdx) : '';
  const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : '');

  if (forcedPath) {
    params.delete('__vercel_path');
    params.delete('route');
    const qs = params.toString();
    req.url = `${forcedPath}${qs ? `?${qs}` : ''}`;
    return;
  }

  const rewriteSegments = getQuerySegments(
    req.query?.__vercel_path ?? params.get('__vercel_path') ?? req.query?.route
  );
  params.delete('__vercel_path');
  params.delete('route');
  const qs = params.toString();

  if (rewriteSegments.length > 0) {
    req.url = `/api/${rewriteSegments.join('/')}${qs ? `?${qs}` : ''}`;
    return;
  }

  if (rawPathname === '/api/index' || rawPathname === '/api/index/') {
    req.url = `/api${qs ? `?${qs}` : ''}`;
    return;
  }

  if (!rawPathname.startsWith('/api')) {
    const cleaned = rawPathname.replace(/^\/+/, '');
    req.url = cleaned ? `/api/${cleaned}${qs ? `?${qs}` : ''}` : `/api${qs ? `?${qs}` : ''}`;
    return;
  }

  req.url = `${rawPathname}${qs ? `?${qs}` : ''}`;
}

export function createVercelHandler(forcedPath?: string) {
  return async function vercelHandler(
    req: VercelRequestLike,
    res: ServerResponse
  ): Promise<void> {
    normalizeVercelUrl(req, forcedPath);

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        res.off('finish', done);
        res.off('close', done);
        resolve();
      };

      res.on('finish', done);
      res.on('close', done);

      try {
        (
          apiApp as unknown as (
            r: IncomingMessage,
            s: ServerResponse,
            next?: (err?: unknown) => void
          ) => void
        )(req, res, (err?: unknown) => {
          if (!res.headersSent) {
            res.statusCode = err ? 500 : 404;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                success: false,
                code: err ? 'INTERNAL_SERVER_ERROR' : 'API_NOT_FOUND',
                message: err
                  ? '서버 요청 처리 중 오류가 발생했습니다.'
                  : '요청한 API 경로를 찾을 수 없습니다.',
              })
            );
          }
          done();
        });
        if (res.writableEnded) {
          done();
        }
      } catch {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              success: false,
              code: 'INTERNAL_SERVER_ERROR',
              message: '서버 요청 처리 중 오류가 발생했습니다.',
            })
          );
        }
        done();
      }
    });
  };
}
