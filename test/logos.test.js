import test from 'node:test';
import assert from 'node:assert/strict';
import { logoSources } from '../web/src/lib.js';

test('logo: primero el sitio del proveedor y de respaldo el servicio de iconos; nada con un sitio inválido', () => {
  assert.deepEqual(logoSources('capcut.com'), ['https://capcut.com/favicon.ico', 'https://icons.duckduckgo.com/ip3/capcut.com.ico']);
  for (const d of ['', null, 'sin-punto', 'a.com/x?y=1', 'evil.com@otro']) assert.deepEqual(logoSources(d), []);
});
