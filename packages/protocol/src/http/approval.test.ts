import { describe, expect, it } from 'vitest'

import {
  AnswerQuestionBodySchema,
  AnswerQuestionsBodySchema,
  ApprovalSchema,
  QuestionSchema,
  ResolveApprovalBodySchema,
} from './index.js'

// S-15 examples E12 (resolved approval) and E15 (question cardinality), with
// the resource field tables for Approval and Question.

const E12_APPROVAL = {
  id: 'a_1',
  sessionId: 's_1',
  turnId: 't_1',
  callId: 'call_1',
  title: '运行命令',
  command: 'yarn test',
  reason: '执行类工具需要批准',
  options: ['allow-once', 'allow-always', 'deny'],
  decision: 'allow-always',
  by: 'user',
  resolvedAt: '2026-12-01T09:00:00Z',
} as const

const QUESTION = {
  id: 'q_1',
  sessionId: 's_1',
  turnId: 't_1',
  text: '选一个方案',
  choices: [
    { id: 'c_1', label: '方案一' },
    { id: 'c_2', label: '方案二' },
    { id: 'c_3', label: '方案三' },
  ],
  cardinality: 'single',
  allowFreeText: true,
} as const

describe('ApprovalSchema', () => {
  it('accepts the E12 resolved approval with decision/by/resolvedAt', () => {
    const parsed = ApprovalSchema.safeParse(E12_APPROVAL)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.by).toBe('user')
  })

  it('accepts a pending approval without resolve fields', () => {
    const { decision: _decision, by: _by, resolvedAt: _resolvedAt, ...pending } = E12_APPROVAL
    expect(ApprovalSchema.safeParse(pending).success).toBe(true)
  })

  it('rejects decisions outside the three options and non-a_ ids', () => {
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, decision: 'allow' }).success).toBe(false)
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, id: 'x_1' }).success).toBe(false)
  })

  it('accepts an optional kind (S-07 R17) and rejects unknown kinds', () => {
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, kind: 'tool' }).success).toBe(true)
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, kind: 'sampling' }).success).toBe(true)
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, kind: 'popup' }).success).toBe(false)
  })

  it('accepts kind "form" with the message/requestedSchema pair (S-07 R16)', () => {
    expect(
      ApprovalSchema.safeParse({
        ...E12_APPROVAL,
        kind: 'form',
        form: {
          message: 'GitHub username?',
          requestedSchema: {
            type: 'object',
            properties: { name: { type: 'string' } },
            required: ['name'],
          },
        },
      }).success,
    ).toBe(true)
    expect(
      ApprovalSchema.safeParse({ ...E12_APPROVAL, kind: 'form', form: { message: 'x' } }).success,
    ).toBe(false)
  })

  it('accepts kind "app" with the App-initiated call input (S-07 R28/E22)', () => {
    expect(
      ApprovalSchema.safeParse({
        ...E12_APPROVAL,
        kind: 'app',
        input: { plan: { source: 'orders.xlsx' } },
      }).success,
    ).toBe(true)
    // And stays valid without it (e.g. a kind:"app" request mid-negotiation).
    expect(ApprovalSchema.safeParse({ ...E12_APPROVAL, kind: 'app' }).success).toBe(true)
  })
})

describe('ResolveApprovalBodySchema', () => {
  it('accepts the E12 body and rejects the E13 body', () => {
    expect(ResolveApprovalBodySchema.safeParse({ decision: 'allow-always' }).success).toBe(true)
    expect(ResolveApprovalBodySchema.safeParse({ decision: 'allow' }).success).toBe(false)
  })

  it('accepts an optional form of string/number/boolean values (S-07 R16)', () => {
    expect(
      ResolveApprovalBodySchema.safeParse({
        decision: 'allow-once',
        form: { name: 'octocat', age: 18, admin: false },
      }).success,
    ).toBe(true)
    expect(
      ResolveApprovalBodySchema.safeParse({ decision: 'allow-once', form: { nested: {} } }).success,
    ).toBe(false)
  })
})

describe('QuestionSchema', () => {
  it('accepts a single-choice question with three choices', () => {
    expect(QuestionSchema.safeParse(QUESTION).success).toBe(true)
  })

  it('accepts an empty choices array (free-text only)', () => {
    expect(
      QuestionSchema.safeParse({
        ...QUESTION,
        choices: [],
        cardinality: 'single',
      }).success,
    ).toBe(true)
  })

  it('accepts an answered question with choiceIds and optional text', () => {
    expect(
      QuestionSchema.safeParse({
        ...QUESTION,
        answer: { choiceIds: ['c_1'], text: '备注' },
        answeredAt: '2026-12-01T09:30:00Z',
      }).success,
    ).toBe(true)
  })

  it('rejects non-q_ ids and unknown cardinality', () => {
    expect(QuestionSchema.safeParse({ ...QUESTION, id: 'question_1' }).success).toBe(false)
    expect(QuestionSchema.safeParse({ ...QUESTION, cardinality: 'any' }).success).toBe(false)
  })
})

// 〔2026-12-15 补 · card V-F〕: `choices[].description` is the optional 1–500
// char user-facing supplement (builtin.md §ask-user 〔2026-12-15 补〕, specs/
// http Question resource table) — carried verbatim on the resource and the
// `question.asked` frame; strictObject keeps rejecting unknown fields.
describe('QuestionChoiceSchema description (card V-F, builtin.md §ask-user 2026-12-15)', () => {
  it('accepts a choice with a 1–500 char description and keeps it on the question', () => {
    const described = { ...QUESTION, choices: [{ id: 'c_1', label: '方案一', description: '零配置的单文件数据库' }] }
    const parsed = QuestionSchema.safeParse(described)
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.choices[0]?.description).toBe('零配置的单文件数据库')
    expect(QuestionSchema.safeParse({ ...QUESTION, choices: [{ id: 'c_1', label: 'A', description: 'x'.repeat(500) }] }).success).toBe(true)
  })

  it('accepts choices without a description (unchanged shape)', () => {
    expect(QuestionSchema.safeParse(QUESTION).success).toBe(true)
  })

  it('rejects an empty and an over-500-char description', () => {
    expect(QuestionSchema.safeParse({ ...QUESTION, choices: [{ id: 'c_1', label: 'A', description: '' }] }).success).toBe(false)
    expect(QuestionSchema.safeParse({ ...QUESTION, choices: [{ id: 'c_1', label: 'A', description: 'x'.repeat(501) }] }).success).toBe(false)
  })

  it('still rejects unknown fields on a choice (strictObject)', () => {
    expect(QuestionSchema.safeParse({ ...QUESTION, choices: [{ id: 'c_1', label: 'A', hint: 'x' }] }).success).toBe(false)
  })
})

// R42〔2026-12-04 补〕: batch questions carry the additive optional group
// fields on the same resource (the `question.asked` frame rides QuestionSchema
// verbatim), so older clients keep parsing group-less questions unchanged.
describe('QuestionSchema batch fields (S-15 R42, builtin.md §ask-user 2026-12-04)', () => {
  it('accepts header/groupId/index/total as additive optional fields', () => {
    expect(
      QuestionSchema.safeParse({
        ...QUESTION,
        header: '数据库',
        groupId: 'c_1',
        index: 1,
        total: 2,
      }).success,
    ).toBe(true)
  })

  it('still accepts a question without any group fields (backwards compatible)', () => {
    expect(QuestionSchema.safeParse(QUESTION).success).toBe(true)
  })

  it('rejects a header over 12 characters and non-integer index/total', () => {
    expect(QuestionSchema.safeParse({ ...QUESTION, header: '这是一个超过十二字符的头部' }).success).toBe(false)
    expect(QuestionSchema.safeParse({ ...QUESTION, index: 0 }).success).toBe(false)
    expect(QuestionSchema.safeParse({ ...QUESTION, total: 1.5 }).success).toBe(false)
  })
})

describe('BatchAnswerItemSchema / AnswerQuestionsBodySchema (S-15 R42)', () => {
  it('accepts an answered item and a skipped item', () => {
    expect(AnswerQuestionsBodySchema.safeParse({
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'], text: '备注' }],
    }).success).toBe(true)
    expect(AnswerQuestionsBodySchema.safeParse({
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', skipped: true }],
    }).success).toBe(true)
  })

  it('a skipped item must not carry choiceIds or text; a plain item needs one of them', () => {
    expect(
      AnswerQuestionsBodySchema.safeParse({ answers: [{ questionId: 'q_1', skipped: true, choiceIds: ['c_1'] }] })
        .success,
    ).toBe(false)
    expect(
      AnswerQuestionsBodySchema.safeParse({ answers: [{ questionId: 'q_1', skipped: true, text: '备注' }] }).success,
    ).toBe(false)
    expect(AnswerQuestionsBodySchema.safeParse({ answers: [{ questionId: 'q_1' }] }).success).toBe(false)
  })

  it('answers must be a non-empty array and items are strict objects', () => {
    expect(AnswerQuestionsBodySchema.safeParse({ answers: [] }).success).toBe(false)
    expect(AnswerQuestionsBodySchema.safeParse({ answers: [{ questionId: 'q_1', nope: 1 }] }).success).toBe(false)
    expect(AnswerQuestionsBodySchema.safeParse({}).success).toBe(false)
  })
})

describe('AnswerQuestionBodySchema', () => {
  it('accepts the E15 body shape (the server rejects it as INVALID_ANSWER)', () => {
    expect(AnswerQuestionBodySchema.safeParse({ choiceIds: ['c_1', 'c_2'] }).success).toBe(true)
    expect(AnswerQuestionBodySchema.safeParse({ text: '就方案三' }).success).toBe(true)
  })

  it('rejects an empty body (R15 needs at least one of choiceIds/text)', () => {
    expect(AnswerQuestionBodySchema.safeParse({}).success).toBe(false)
    expect(AnswerQuestionBodySchema.safeParse({ choiceIds: 'c_1' }).success).toBe(false)
  })
})
