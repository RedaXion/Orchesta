import { describe, it, expect } from 'vitest';
import { computeNextRunUtc } from '../src/lib/cron-parser';
import { newId, sha256Hex } from '../src/lib/ids';
import { buildDefaultStarterGraph, topologicalSort } from '../src/engine/graph-runner';

describe('Cron Parser (Master Heartbeat Scheduler)', () => {
  it('computes every-5-minutes schedule accurately', () => {
    const base = new Date('2026-12-16T10:02:30.000Z');
    const next = computeNextRunUtc('*/5 * * * *', base);
    expect(next).toBe('2026-12-16T10:05:00.000Z');
  });

  it('computes daily 09:00 UTC schedule', () => {
    const base = new Date('2026-12-16T10:00:00.000Z');
    const next = computeNextRunUtc('0 9 * * *', base);
    expect(next).toBe('2026-12-17T09:00:00.000Z');
  });

  it('rejects malformed cron expressions', () => {
    expect(() => computeNextRunUtc('* * *')).toThrow();
    expect(() => computeNextRunUtc('99 * * * *')).toThrow();
  });
});

describe('ID and Hashing Helpers', () => {
  it('generates prefixed sortable unique IDs', () => {
    const id1 = newId('tsk');
    const id2 = newId('tsk');
    expect(id1.startsWith('tsk_')).toBe(true);
    expect(id1).not.toBe(id2);
  });

  it('computes deterministic SHA-256 hashes for doom-loop detection', async () => {
    const h1 = await sha256Hex('web_search:{"q":"ai agents"}');
    const h2 = await sha256Hex('web_search:{"q":"ai agents"}');
    expect(h1).toBe(h2);
    expect(h1.length).toBe(64);
  });
});

describe('n8n-Style Project Graph Topological Sort', () => {
  it('orders the starter DAG from trigger to output', () => {
    const { nodes, edges } = buildDefaultStarterGraph('Demo', 'Objetivo');
    const ordered = topologicalSort(nodes, edges);
    expect(ordered[0].id).toBe('node_trigger');
    expect(ordered[ordered.length - 1].id).toBe('node_output');
  });

  it('rejects circular graphs to prevent infinite loops', () => {
    const { nodes, edges } = buildDefaultStarterGraph('Demo', 'Objetivo');
    edges.push({ id: 'cycle', source: 'node_output', target: 'node_ceo' });
    expect(() => topologicalSort(nodes, edges)).toThrow(/ciclo infinito/i);
  });
});
