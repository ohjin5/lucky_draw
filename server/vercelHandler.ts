import type { IncomingMessage, ServerResponse } from 'node:http';
import { apiApp } from './app.ts';

export interface VercelRequestLike extends IncomingMessage {
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

export function normalizeVercelUrl(req: VercelRequestLike, forcedPath?: string): void {
  const rawUrl = req.url || '/';
  const qIdx = rawUrl.indexOf('?');
  const rawSearch = qIdx >= 0 ? rawUrl.slice(qIdx) : '';

  if (forcedPath) {
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    if (pathname !== forcedPath) {
      req.url = `${forcedPath}${rawSearch}`;
    }
    return;
  }

  if (!rawUrl.startsWith('/api')) {
    const routeParam = req.query?.route;
    if (routeParam) {
      const segments = Array.isArray(routeParam) ? routeParam : [routeParam];
      const joined = segments
        .map((s) => String(s).replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/');
      const params = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : '');
      params.delete('route');
      const qs = params.toString();
      req.url = `/api/${joined}${qs ? `?${qs}` : ''}`;
      return;
    }
    req.url = rawUrl.startsWith('/') ? `/api${rawUrl}` : `/api/${rawUrl}`;
  }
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
