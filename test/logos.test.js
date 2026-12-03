import test from 'node:test';
import assert from 'node:assert/strict';
import { logoSources } from '../web/src/lib.js';

test('logo: primero el sitio del proveedor y de respaldo el servicio de iconos; nada con un sitio inválido', () => {
  assert.deepEqual(logoSources('canva.com'), ['https://canva.com/favicon.ico', 'https://icons.duckduckgo.com/ip3/canva.com.ico']);
  assert.deepEqual(logoSources('ChatGPT.com'), ['https://icons.duckduckgo.com/ip3/ChatGPT.com.ico']);
  for (const d of ['', null, 'sin-punto', 'a.com/x?y=1', 'evil.com@otro']) assert.deepEqual(logoSources(d), []);
});
