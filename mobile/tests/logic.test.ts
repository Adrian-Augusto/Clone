import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBytes, formatDate, formatDuration } from '../services/format.ts';
import { detectPlatform, extractUrl } from '../services/platform.ts';

test('extractUrl pega a URL dentro de texto de compartilhamento', () => {
  assert.equal(extractUrl('Olha isso https://vm.tiktok.com/ZM123/ muito bom!'), 'https://vm.tiktok.com/ZM123/');
  assert.equal(extractUrl('(https://www.instagram.com/reel/abc123/).'), 'https://www.instagram.com/reel/abc123/');
  assert.equal(extractUrl('sem link'), null);
});

test('detectPlatform', () => {
  assert.equal(detectPlatform('https://www.tiktok.com/@a/video/1'), 'tiktok');
  assert.equal(detectPlatform('https://vm.tiktok.com/x'), 'tiktok');
  assert.equal(detectPlatform('veja https://instagram.com/reel/abc'), 'instagram');
  assert.equal(detectPlatform('https://tiktok.com.evil.com/x'), null);
  assert.equal(detectPlatform('https://example.com'), null);
  assert.equal(detectPlatform('lixo'), null);
});

test('formatBytes não inventa valores', () => {
  assert.equal(formatBytes(undefined), undefined);
  assert.equal(formatBytes(0), undefined);
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(512), '512 B');
});

test('formatDuration', () => {
  assert.equal(formatDuration(undefined), undefined);
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3725), '1:02:05');
});

test('formatDate', () => {
  const now = new Date(2026, 11, 6, 20, 0);
  assert.match(formatDate(new Date(2026, 11, 6, 9, 5).toISOString(), now), /^Hoje, 09:05$/);
  assert.match(formatDate(new Date(2026, 11, 5, 23, 59).toISOString(), now), /^Ontem, 23:59$/);
  assert.match(formatDate(new Date(2026, 10, 1, 8, 0).toISOString(), now), /^01\/11\/2026, 08:00$/);
});
