import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayBogota, nextDue, daysBetween, cycleState } from '../src/dates.js';

const mensual = (d) => ({ frequency: 'mensual', due_day: d });

test('nextDue mensual día 21', () => {
  assert.equal(nextDue(mensual(21), '2026-12-01'), '2026-12-21');
  assert.equal(nextDue(mensual(21), '2026-12-21'), '2026-12-21');
  assert.equal(nextDue(mensual(21), '2026-12-22'), '2027-01-21');
});

test('nextDue recorta día 31 al último día del mes', () => {
  assert.equal(nextDue(mensual(31), '2027-02-01'), '2027-02-28');
  assert.equal(nextDue(mensual(31), '2028-02-01'), '2028-02-29');
  assert.equal(nextDue(mensual(30), '2026-04-01'), '2026-04-30');
});

test('nextDue anual 16 julio', () => {
  const s = { frequency: 'anual', due_day: 16, due_month: 7 };
  assert.equal(nextDue(s, '2026-12-01'), '2027-07-16');
  assert.equal(nextDue(s, '2026-07-16'), '2026-07-16');
});

test('nextDue anual 29 febrero cae en 28 en año no bisiesto', () => {
  const s = { frequency: 'anual', due_day: 29, due_month: 2 };
  assert.equal(nextDue(s, '2027-01-01'), '2027-02-28');
  assert.equal(nextDue(s, '2028-01-01'), '2028-02-29');
});

test('nextDue variable sin ref_day es null; con ref_day es mensual', () => {
  assert.equal(nextDue({ frequency: 'variable' }, '2026-12-01'), null);
  assert.equal(nextDue({ frequency: 'variable', ref_day: 12 }, '2026-12-13'), '2027-01-12');
});

test('todayBogota usa la fecha de Bogotá, no la del servidor', () => {
  assert.equal(todayBogota(new Date('2026-12-02T03:30:00Z')), '2026-12-01');
  assert.equal(todayBogota(new Date('2026-12-02T05:30:00Z')), '2026-12-02');
});

test('daysBetween', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-06'), 5);
  assert.equal(daysBetween('2026-12-06', '2026-12-01'), -5);
});

test('cycleState', () => {
  assert.equal(cycleState('2026-12-06', '2026-12-01', 5), 'por_pagar');
  assert.equal(cycleState('2026-12-07', '2026-12-01', 5), 'proxima');
  assert.equal(cycleState('2026-11-30', '2026-12-01', 5), 'vencida');
  assert.equal(cycleState('2026-12-01', '2026-12-01', 5), 'por_pagar');
  assert.equal(cycleState(null, '2026-12-01', 5), 'proxima');
});
