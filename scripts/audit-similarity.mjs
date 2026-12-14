// audit-similarity.mjs — 判据 A（逐字重合）的机器化门禁。卡 R0.3。
//
// 用法:
//   node scripts/audit-similarity.mjs --candidate <dir>… --reference <dir>… [--threshold 0.10] [--top 30]
//   --candidate 是 v2 目录（可多次传入）；--reference 是 v1 目录（仓内，可多次传入）。
//   外部参照目录只能由人类在门禁时手动传入，执行者不得自行指定旧仓路径。
//
// 算法（卡内 ①–⑥）:
//   ① 收集文本源文件（扩展名 .ts .tsx .css .json .md .mjs .html .svg），
//      跳过 dist/、node_modules/、*.test.*、yarn.lock。
//   ② 归一化：去注释 → 长字符串（内容 > 16 字符）内部统一替换为占位符 `str` →
//      去标点 → 按空白、驼峰与下划线边界切分词法单元 → 转小写 →
//      纯数字字面量统一替换为占位符 `num`。
//   ③ 每个参照文件取 6-gram，双 FNV-1a(32) 哈希后存入全局参照集合（Set）。
//   ④ 候选文件重合率 = 命中参照集合的 6-gram 数 / 该文件 6-gram 总数；
//      总数不足 30 的文件跳过。
//   ⑤ 重合率 > 阈值的文件列出；任一存在则退出码 1。
//   ⑥ 按重合率降序输出前 N 个文件，每个附最相似的三段 6-gram 原文
//      （取命中位置的首、中、尾三处，原文为归一化坐标下的源文片段，便于人工复核）。
//
// 已知局限（卡内原文）: 短文件、样板代码（如 Zod schema 声明、Electron 窗口创建）天然重合率高，
// 需人工复核；通过审计不等于法律意义上的独立。
//
// 参照集合是所有参照文件的并集；候选文件本身也在参照目录里时会 100% 命中，这是预期行为。
// 未传 --reference 时参照集合为空，任何候选都无法命中，恒退出码 0——门禁只在传入参照时有效。
//
// 实现备注: 模板字面量中的 ${...} 表达式按代码处理（不随长字符串一起掩码）；
// .json 只做字符串掩码，.md/.html/.svg 只去 HTML 注释、不做字符串掩码；
// 非 ASCII 词法单元（如中文）不参与 6-gram；退出码：0=干净，1=有超标文件，2=用法错误。

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.json', '.md', '.mjs', '.html', '.svg']);
const SKIP_DIR_NAMES = new Set(['dist', 'node_modules']);
const GRAM_SIZE = 6;
const MIN_GRAMS = 30;
const LONG_STRING_MIN = 16;
const NUM_PLACEHOLDER = 'num';
const STR_PLACEHOLDER = 'str';

// ① 收集一个目录树下的全部文本源文件（路径升序，保证输出确定）。
export function collectFiles(root) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIR_NAMES.has(entry.name)) walk(path);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === 'yarn.lock' || entry.name.includes('.test.')) continue;
      if (!TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      out.push(path);
    }
  };
  walk(resolve(root));
  return out;
}

// 语言分组：行注释 / 块注释 / 字符串引号种类 / 是否解析模板字面量。
const SYNTAX_PROFILES = {
  '.ts': { line: true, block: true, quotes: ['"', "'", '`'], template: true },
  '.tsx': { line: true, block: true, quotes: ['"', "'", '`'], template: true },
  '.mjs': { line: true, block: true, quotes: ['"', "'", '`'], template: true },
  '.css': { line: false, block: true, quotes: ['"', "'"], template: false },
  '.json': { line: false, block: false, quotes: ['"'], template: false },
};

// 找到与 src[start] 处引号配对的结束下标（越过转义符），返回结束引号之后的位置。
function skipNestedString(src, start, end) {
  const quote = src[start];
  let k = start + 1;
  while (k < end) {
    if (src[k] === '\\') {
      k += 2;
      continue;
    }
    if (src[k] === quote) return k + 1;
    k++;
  }
  return end;
}

// src[start] 指向 `${` 之后的第一个字符；返回与该 '{' 配对的 '}' 的下标。
function matchTemplateBrace(src, start, end) {
  let depth = 1;
  let k = start;
  while (k < end && depth > 0) {
    const c = src[k];
    if (c === '"' || c === "'" || c === '`') {
      k = skipNestedString(src, k, end);
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    k++;
  }
  return Math.min(k, end) - 1;
}

// 把一个字符串字面量写入输出：长字符串整体掩码为占位符，短字符串保留内容；
// 模板字面量中的 ${...} 表达式按代码递归处理。返回结束引号之后的位置。
function scanStringLiteral(src, start, end, profile, out) {
  const quote = src[start];
  if (quote === '`' && profile.template) {
    const segments = [];
    let plainStart = start + 1;
    let k = start + 1;
    while (k < end) {
      if (src[k] === '\\') {
        k += 2;
        continue;
      }
      if (src[k] === '`') break;
      if (src[k] === '$' && src[k + 1] === '{') {
        const braceEnd = matchTemplateBrace(src, k + 2, end);
        segments.push({ type: 'plain', start: plainStart, end: k });
        segments.push({ type: 'code', start: k + 2, end: braceEnd });
        k = braceEnd + 1;
        plainStart = k;
        continue;
      }
      k++;
    }
    segments.push({ type: 'plain', start: plainStart, end: Math.min(k, end) });
    for (const segment of segments) {
      if (segment.type === 'plain') {
        const text = src.slice(segment.start, segment.end);
        out.push(text.length > LONG_STRING_MIN ? ` ${STR_PLACEHOLDER} ` : ` ${text} `);
      } else {
        out.push(' ');
        stripRange(src, segment.start, segment.end, profile, out);
        out.push(' ');
      }
    }
    return Math.min(k + 1, end);
  }
  let contentEnd = skipNestedString(src, start, end);
  const inner = src.slice(start + 1, Math.max(start + 1, contentEnd - 1));
  out.push(inner.length > LONG_STRING_MIN ? ` ${STR_PLACEHOLDER} ` : ` ${inner} `);
  return contentEnd;
}

// ② 去注释 + 长字符串掩码：扫描 [from, to) 区间，把清洗后的文本追加进 out。
function stripRange(src, from, to, profile, out) {
  let i = from;
  while (i < to) {
    const c = src[i];
    if (profile.line && c === '/' && src[i + 1] === '/') {
      while (i < to && src[i] !== '\n') i++;
      continue;
    }
    if (profile.block && c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < to - 1 && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i = Math.min(i + 2, to);
      out.push(' ');
      continue;
    }
    if (profile.quotes.includes(c)) {
      i = scanStringLiteral(src, i, to, profile, out);
      continue;
    }
    out.push(c);
    i++;
  }
}

// ② 归一化前半段：按扩展名去注释、掩码长字符串；.md/.html/.svg 只去 HTML 注释。
export function stripSource(src, extension) {
  const ext = extension.toLowerCase();
  if (ext === '.md' || ext === '.html' || ext === '.svg') {
    return src.replace(/<!--[\s\S]*?-->/g, ' ');
  }
  const profile = SYNTAX_PROFILES[ext] ?? { line: true, block: true, quotes: ['"', "'", '`'], template: true };
  const out = [];
  stripRange(src, 0, src.length, profile, out);
  return out.join('');
}

// 驼峰边界切分：lower/digit→Upper 与 UPPERUpper→UPPER Upper 处断开；返回 [子词, 绝对起点]。
function splitIdentifier(word, base) {
  const parts = [];
  let start = 0;
  for (let i = 1; i < word.length; i++) {
    const prev = word[i - 1];
    const cur = word[i];
    const next = word[i + 1] ?? '';
    const boundary =
      (/[a-z0-9]/.test(prev) && /[A-Z]/.test(cur)) ||
      (/[A-Z]/.test(prev) && /[A-Z]/.test(cur) && /[a-z]/.test(next));
    if (boundary) {
      parts.push([word.slice(start, i), base + start]);
      start = i;
    }
  }
  parts.push([word.slice(start), base + start]);
  return parts;
}

// ② 归一化后半段：去标点与下划线（1:1 替换为空格，保持偏移量）、切词、转小写、数字占位。
export function tokenize(cleaned) {
  const plain = cleaned.replace(/[^A-Za-z0-9]/g, ' ');
  const tokens = [];
  const word = /[A-Za-z0-9]+/g;
  let match;
  while ((match = word.exec(plain)) !== null) {
    for (const [text, start] of splitIdentifier(match[0], match.index)) {
      const lower = text.toLowerCase();
      tokens.push({
        text: /^\d+$/.test(lower) ? NUM_PLACEHOLDER : lower,
        start,
        end: start + text.length,
      });
    }
  }
  return { plain, tokens };
}

function fnv1a32(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// ③ 单个 6-gram 的哈希：两个不同种子的 FNV-1a(32) 拼成 64 位键。
export function gramHashes(tokens) {
  const total = Math.max(0, tokens.length - GRAM_SIZE + 1);
  const hashes = new Array(total);
  for (let i = 0; i < total; i++) {
    let key = '';
    for (let j = 0; j < GRAM_SIZE; j++) key += `${tokens[i + j].text}\u001f`;
    hashes[i] = `${fnv1a32(key, 0x811c9dc5).toString(36)}.${fnv1a32(key, 0x9747b28c).toString(36)}`;
  }
  return hashes;
}

// ⑥ 取三段最相似原文：命中位置的首、中、尾三处（去重）。
function pickSampleIndices(hitIndices) {
  if (hitIndices.length <= 3) return hitIndices.slice();
  return [...new Set([hitIndices[0], hitIndices[Math.floor(hitIndices.length / 2)], hitIndices[hitIndices.length - 1]])];
}

function gramExcerpt(plain, tokens, index) {
  const from = tokens[index].start;
  const to = tokens[index + GRAM_SIZE - 1].end;
  return plain.slice(from, to).replace(/\s+/g, ' ').trim();
}

// ③④⑤ 主流程：参照集合并集 → 逐候选算重合率 → 列出超标文件（降序截前 N）。
export function runAudit({ candidates, references, threshold = 0.1, top = 30 }) {
  const warnings = [];
  const refGrams = new Set();
  let refFiles = 0;
  for (const dir of references) {
    const files = collectFiles(dir);
    if (files.length === 0 && !statExists(dir)) warnings.push(`reference 目录不存在或为空: ${dir}`);
    for (const file of files) {
      refFiles++;
      const { tokens } = tokenize(stripSource(readFileSync(file, 'utf8'), extname(file)));
      for (const hash of gramHashes(tokens)) refGrams.add(hash);
    }
  }

  const flaggedAll = [];
  const seen = new Set();
  let candFiles = 0;
  let skippedShort = 0;
  for (const dir of candidates) {
    const files = collectFiles(dir);
    if (files.length === 0 && !statExists(dir)) warnings.push(`candidate 目录不存在或为空: ${dir}`);
    for (const file of files) {
      const key = resolve(file);
      if (seen.has(key)) continue;
      seen.add(key);
      candFiles++;
      const { plain, tokens } = tokenize(stripSource(readFileSync(file, 'utf8'), extname(file)));
      const hashes = gramHashes(tokens);
      if (hashes.length < MIN_GRAMS) {
        skippedShort++;
        continue;
      }
      let hits = 0;
      const hitIndices = [];
      for (let i = 0; i < hashes.length; i++) {
        if (refGrams.has(hashes[i])) {
          hits++;
          hitIndices.push(i);
        }
      }
      const rate = hits / hashes.length;
      if (rate > threshold) {
        flaggedAll.push({
          file,
          rate,
          hits,
          total: hashes.length,
          samples: pickSampleIndices(hitIndices).map((index) => gramExcerpt(plain, tokens, index)),
        });
      }
    }
  }

  flaggedAll.sort((a, b) => b.rate - a.rate || a.file.localeCompare(b.file));
  return {
    flagged: flaggedAll.slice(0, top),
    flaggedCount: flaggedAll.length,
    stats: { candFiles, skippedShort, refFiles, refGrams: refGrams.size },
    warnings,
  };
}

function statExists(path) {
  try {
    return statSync(resolve(path)).isDirectory();
  } catch {
    return false;
  }
}

export function parseArgs(argv) {
  const opts = { candidates: [], references: [], threshold: 0.1, top: 30 };
  const takeValue = (name) => {
    const value = argv.shift();
    if (value === undefined) throw new Error(`--${name} 需要一个值`);
    return value;
  };
  while (argv.length > 0) {
    const arg = argv.shift();
    if (arg === '--candidate') opts.candidates.push(takeValue('candidate'));
    else if (arg === '--reference') opts.references.push(takeValue('reference'));
    else if (arg === '--threshold') {
      const value = Number(takeValue('threshold'));
      if (!(value >= 0 && value <= 1)) throw new Error('--threshold 需为 0 到 1 之间的数');
      opts.threshold = value;
    } else if (arg === '--top') {
      const value = Number(takeValue('top'));
      if (!Number.isInteger(value) || value < 1) throw new Error('--top 需为正整数');
      opts.top = value;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  if (opts.candidates.length === 0) throw new Error('至少需要一个 --candidate 目录');
  return opts;
}

function printReport(result, threshold, top) {
  const { flagged, flaggedCount, stats, warnings } = result;
  for (const warning of warnings) console.error(`warning: ${warning}`);
  console.log(
    `candidates: ${stats.candFiles} file(s) scanned, skipped short (<${MIN_GRAMS} grams): ${stats.skippedShort} | ` +
      `references: ${stats.refFiles} file(s), unique 6-grams: ${stats.refGrams}` +
      (stats.refGrams === 0 ? ' (empty reference set — nothing can match)' : '') +
      ` | threshold: ${threshold}, top: ${top}`,
  );
  console.log(`flagged files: ${flaggedCount}`);
  flagged.forEach((entry, i) => {
    const percent = (entry.rate * 100).toFixed(2);
    console.log(`${i + 1}. ${percent}%  (hits ${entry.hits}/${entry.total} grams)  ${entry.file}`);
    for (const sample of entry.samples) console.log(`   sample: \`${sample}\``);
  });
  console.log(
    flaggedCount > 0
      ? `RESULT: ${flaggedCount} file(s) above threshold (exit 1)`
      : 'RESULT: no candidate file exceeds threshold (exit 0)',
  );
}

// 直接运行时才执行 CLI（被测试导入时 argv[1] 是测试文件，不执行）。仅用后缀比较，避免引入 node:url。
if (process.argv[1] !== undefined && process.argv[1].endsWith('audit-similarity.mjs')) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`usage: node scripts/audit-similarity.mjs --candidate <dir>… --reference <dir>… [--threshold 0.10] [--top 30]\nerror: ${error.message}`);
    process.exit(2);
  }
  const result = runAudit(opts);
  printReport(result, opts.threshold, opts.top);
  process.exit(result.flaggedCount > 0 ? 1 : 0);
}
