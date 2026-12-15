import test from 'node:test';
import assert from 'node:assert/strict';
import { readSafeJsonResponse } from './adminApi.ts';

test('readSafeJsonResponse parses valid JSON response cleanly', async () => {
  const res = new Response(JSON.stringify({ success: true, authenticated: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  const parsed = await readSafeJsonResponse<{ success: boolean; authenticated: boolean }>(res);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.status, 200);
  assert.equal(parsed.isJson, true);
  assert.deepEqual(parsed.data, { success: true, authenticated: true });
});

test('readSafeJsonResponse handles plain-text or HTML 404 responses without throwing', async () => {
  const plain404 = new Response('The page could not be found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  const plainParsed = await readSafeJsonResponse(plain404);
  assert.equal(plainParsed.ok, false);
  assert.equal(plainParsed.status, 404);
  assert.equal(plainParsed.isJson, false);
  assert.equal(plainParsed.data, null);

  const html502 = new Response('<!doctype html><html><body>502 Bad Gateway</body></html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });
  const htmlParsed = await readSafeJsonResponse(html502);
  assert.equal(htmlParsed.ok, false);
  assert.equal(htmlParsed.status, 502);
  assert.equal(htmlParsed.isJson, false);
  assert.equal(htmlParsed.data, null);
});
