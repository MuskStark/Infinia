#!/usr/bin/env node
'use strict';
// Infinia official package app.infinia.text-tools — a zero-dependency
// stdio MCP server (JSON-RPC 2.0, one message per line). Node >= 18.
const readline = require('node:readline');

const SERVER_NAME = 'text-tools';
const SERVER_VERSION = '1.0.0';

const TOOLS = [
  {
    name: 'count_text',
    description: 'Count characters, words and lines of a text.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The text to count.' } },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'convert_case',
    description: 'Convert the case of a text: upper, lower or title.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The text to convert.' },
        mode: { type: 'string', enum: ['upper', 'lower', 'title'], description: 'The target case.' },
      },
      required: ['text', 'mode'],
      additionalProperties: false,
    },
  },
  {
    name: 'compact_blank_lines',
    description: 'Collapse runs of blank lines to one, trim trailing spaces on lines.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The text to compact.' } },
      required: ['text'],
      additionalProperties: false,
    },
  },
];

function countText(text) {
  const characters = Array.from(text).length;
  const words = text.split(/\s+/).filter(function (word) { return word !== ''; }).length;
  const lines = text === '' ? 0 : text.split(/\r\n|\r|\n/).length;
  return { characters: characters, words: words, lines: lines };
}

function convertCase(text, mode) {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  return text.replace(/(^|[\s\p{P}])(\p{L})/gu, function (all, lead, letter) {
    return lead + letter.toUpperCase() + all.slice(lead.length + letter.length).toLowerCase();
  });
}

function compactBlankLines(text) {
  const lines = text.split(/\r\n|\r|\n/).map(function (line) { return line.replace(/[ \t]+$/, ''); });
  const kept = [];
  for (const line of lines) {
    if (line === '' && (kept.length === 0 || kept[kept.length - 1] === '')) continue;
    kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  return kept.join('\n');
}

function callTool(name, args) {
  if (name === 'count_text') return JSON.stringify(countText(String(args.text)));
  if (name === 'convert_case') return convertCase(String(args.text), String(args.mode));
  if (name === 'compact_blank_lines') return compactBlankLines(String(args.text));
  throw new Error('unknown tool: ' + name);
}

function respond(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: id, result: result }) + '\n');
}

function respondError(id, code, message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: id, error: { code: code, message: message } }) + '\n');
}

function handleMessage(message) {
  if (message === null || typeof message !== 'object') {
    respondError(null, -32600, 'invalid request');
    return;
  }
  const id = typeof message.id === 'undefined' ? null : message.id;
  const isNotification = typeof message.id === 'undefined' || message.id === null;
  if (typeof message.method !== 'string') {
    if (!isNotification) respondError(id, -32600, 'missing method');
    return;
  }
  if (isNotification) return; // e.g. notifications/initialized: nothing to answer
  if (message.method === 'initialize') {
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    respond(id, {
      protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    });
    return;
  }
  if (message.method === 'tools/list') {
    respond(id, { tools: TOOLS });
    return;
  }
  if (message.method === 'tools/call') {
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    try {
      respond(id, { content: [{ type: 'text', text: callTool(String(params.name), args) }], isError: false });
    } catch (error) {
      respond(id, {
        content: [{ type: 'text', text: error && error.message ? String(error.message) : 'tool call failed' }],
        isError: true,
      });
    }
    return;
  }
  respondError(id, -32601, 'method not found: ' + message.method);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', function (line) {
  const trimmed = line.trim();
  if (trimmed === '') return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch (error) {
    respondError(null, -32700, 'parse error');
    return;
  }
  handleMessage(message);
});
rl.on('close', function () { process.exit(0); });
