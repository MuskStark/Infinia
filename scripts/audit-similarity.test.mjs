// R0.3 相似度审计的验收测试（卡内 4 例）。
// 夹具全部为本测试手写的虚构文本，不含任何真实产品代码。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, 'audit-similarity.mjs');
const repoRoot = join(here, '..');

// 夹具一：虚构的「货架槽位」模块，归一化后远超 30 个 6-gram。
const WIDGET_TS = `// fixture: hand written widget shelf module for the similarity audit suite
export interface ShelfSlot {
  slotLabel: string;
  slotCapacity: number;
}

export function arrangeShelfSlots(slots, requestedWidth) {
  const sortedSlots = slots.slice().sort((left, right) => left.slotCapacity - right.slotCapacity);
  const packedRows = [];
  let remainingWidth = requestedWidth;
  for (const slot of sortedSlots) {
    if (slot.slotLabel.length === 0) continue;
    if (slot.slotCapacity > remainingWidth) {
      packedRows.push({ label: slot.slotLabel, overflow: true });
      continue;
    }
    remainingWidth -= slot.slotCapacity;
    packedRows.push({ label: slot.slotLabel, overflow: false });
  }
  return { packedRows, leftoverWidth: remainingWidth };
}
`;

// 夹具二：虚构的「花园浇水」模块，与夹具一、三无共同词法序列。
const GARDEN_TS = `// fixture: invented garden watering scheduler, unrelated on purpose
export function planWateringRounds(beds, forecastRainMillimetres) {
  const drynessScores = beds.map((bed) => bed.area * bed.drynessFactor);
  const totalThirst = drynessScores.reduce((sum, value) => sum + value, 0);
  if (forecastRainMillimetres >= 8) {
    return { rounds: [], reason: "rain covers every bed tonight" };
  }
  const rounds = [];
  let leftToWater = totalThirst;
  while (leftToWater > 0) {
    const share = Math.min(leftToWater, 40);
    rounds.push(share);
    leftToWater -= share;
  }
  return { rounds, reason: "manual watering plan" };
}
`;

// 夹具三：虚构的「纸鸢观测」笔记（参照侧，与候选侧无共同词法序列）。
const KITE_MD = `# Kite observation log (fixture)

Spring winds hold steadiest over open fields before noon.
Record lift speed, line length and release angle for every flight:

- grade three wind favors the long tailed rigid wing frame
- grade five wind requires reeling one third of the line back
- evening airflow weakens early, so land before the light fades

Rainy days stay grounded; spools dry inside the wooden chest.
`;

// 夹具四：不足 30 个 6-gram 的短文件，应被跳过。
const TINY_TS = `// fixture: too short to audit
export const teapotLidCount = 3;
`;

function makeFixtureTree(files) {
  const root = mkdtempSync(join(tmpdir(), 'infinia-audit-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

function runCli(args) {
  return spawnSync(process.execPath, [scriptPath, ...args], { cwd: repoRoot, encoding: 'utf8' });
}

function cleanup(...dirs) {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

test('A1 完全相同的文件被标记（退出码 1，重合率 100%）', () => {
  const cand = makeFixtureTree({ 'src/widget.ts': WIDGET_TS });
  const ref = makeFixtureTree({ 'lib/widget.ts': WIDGET_TS });
  try {
    const r = runCli(['--candidate', cand, '--reference', ref, '--threshold', '0.10']);
    assert.equal(r.status, 1, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout, /flagged files: 1/);
    assert.match(r.stdout, /widget\.ts/);
    assert.match(r.stdout, /100\.00%/);
  } finally {
    cleanup(cand, ref);
  }
});

test('A2 仅改名的文件被标记（内容相同、文件名不同）', () => {
  const cand = makeFixtureTree({ 'src/renamed_gadget.ts': WIDGET_TS });
  const ref = makeFixtureTree({ 'lib/widget.ts': WIDGET_TS });
  try {
    const r = runCli(['--candidate', cand, '--reference', ref, '--threshold', '0.10']);
    assert.equal(r.status, 1, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout, /flagged files: 1/);
    assert.match(r.stdout, /renamed_gadget\.ts/);
    assert.match(r.stdout, /100\.00%/);
  } finally {
    cleanup(cand, ref);
  }
});

test('A3 无关文件通过（退出码 0），短文件被跳过', () => {
  const cand = makeFixtureTree({ 'src/garden.ts': GARDEN_TS, 'src/tiny.ts': TINY_TS });
  const ref = makeFixtureTree({ 'docs/kite.md': KITE_MD });
  try {
    const r = runCli(['--candidate', cand, '--reference', ref, '--threshold', '0.10']);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout, /flagged files: 0/);
    assert.match(r.stdout, /skipped short \(<30 grams\): 1/);
  } finally {
    cleanup(cand, ref);
  }
});

test('A4 阈值调高后，之前被标记的相同文件通过（退出码 0）', () => {
  const cand = makeFixtureTree({ 'src/widget.ts': WIDGET_TS });
  const ref = makeFixtureTree({ 'lib/widget.ts': WIDGET_TS });
  try {
    const r = runCli(['--candidate', cand, '--reference', ref, '--threshold', '1']);
    assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout, /flagged files: 0/);
  } finally {
    cleanup(cand, ref);
  }
});
