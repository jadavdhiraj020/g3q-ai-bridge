// Controlled timings from the routed quiz and scripted AI in browser-bridge-test.
// These measurements do not represent live provider latency or accuracy.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

function parseTimings(log) {
  const pattern = /^\[G3Q Timing\] (.+?) total=(\d+)ms ai=(\d+)ms fill=(\d+)ms submit=(\d+)ms$/gm;
  return [...String(log).matchAll(pattern)].map(m => ({
    type: m[1], total: Number(m[2]), ai: Number(m[3]), fill: Number(m[4]), submit: Number(m[5])
  }));
}

function percentile(values, p) {
  if (!values.length) throw new Error('No timings available');
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(p * sorted.length) - 1];
}

function summarize(rows) {
  if (!rows.length) throw new Error('No timings available');
  const stages = {};
  for (const name of ['total', 'ai', 'fill', 'submit']) {
    const values = rows.map(row => row[name]);
    stages[name] = { medianMs: percentile(values, 0.5), p95Ms: percentile(values, 0.95), maxMs: Math.max(...values) };
  }
  return { samples: rows.length, totalAtMost2Seconds: rows.filter(row => row.total <= 2000).length, stages };
}

if (require.main === module) {
  const runs = process.argv[2] == null ? 3 : Number(process.argv[2]);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) {
    console.error('Usage: node tests/benchmark-pipeline.cjs [runs 1-20]');
    process.exitCode = 1;
  } else {
    const rows = [];
    for (let i = 0; i < runs; i++) {
      const run = spawnSync(process.execPath, [path.join(__dirname, 'browser-bridge-test.cjs')], {
        cwd: path.join(__dirname, '..'), env: process.env, encoding: 'utf8', timeout: 130000, maxBuffer: 2 * 1024 * 1024
      });
      if (run.status !== 0) throw new Error(`Browser simulation ${i + 1} failed: ${run.error?.message || run.stderr || run.stdout}`);
      const sample = parseTimings(run.stdout);
      if (sample.length !== 10 || !/Browser bridge passed 10/.test(run.stdout)) throw new Error(`Browser simulation ${i + 1} did not produce 10 verified timings`);
      rows.push(...sample);
    }
    const byType = {};
    for (const type of new Set(rows.map(row => row.type))) byType[type] = summarize(rows.filter(row => row.type === type));
    console.log(JSON.stringify({ runs, note: 'Simulated pages and scripted AI; total includes submission.', overall: summarize(rows), byType }, null, 2));
  }
}

module.exports = { parseTimings, percentile, summarize };
