import { describe, expect, it } from 'vitest'

import { parseAttachmentTag, planBatch, planByTags, planSingle } from './plan.js'
import { SKIPPED_TAG_REASON } from './plan.js'

/**
 * The send planner (specs/mail R18, R19, E8): attachment tags parse from the
 * file name, batches intersect contact tags with group tags deterministically,
 * unparsable files are ignored and empty recipient sets skip their tag;
 * single plans one direct message, by-contact-tags plans one per member.
 */

const template = {
  subject: 'Quarterly',
  cc: [] as string[],
  bcc: [] as string[],
  text: 'Report',
  html: '<b>Report</b>',
  attachments: [] as string[],
}

describe('parseAttachmentTag (R19)', () => {
  it('reads the text between the last underscore and the extension', () => {
    expect(parseAttachmentTag('report_East.pdf')).toBe('East')
    expect(parseAttachmentTag('quarter_region_West.pdf')).toBe('West')
    expect(parseAttachmentTag('a_b_c.txt')).toBe('c')
  })

  it('answers null for files without a parsable tag', () => {
    expect(parseAttachmentTag('README')).toBeNull()
    expect(parseAttachmentTag('report.pdf')).toBeNull()
    expect(parseAttachmentTag('.hidden')).toBeNull()
    expect(parseAttachmentTag('x_.pdf')).toBeNull()
    expect(parseAttachmentTag('note_v2')).toBeNull()
  })
})

describe('planBatch (R19, E8)', () => {
  const tags = [
    { id: 1, name: 'East' },
    { id: 2, name: 'West' },
    { id: 3, name: 'Customer' },
    { id: 4, name: 'VIP' },
  ]
  const contacts = [
    { email: 'alice@x.com', tagIds: [1, 3] },
    { email: 'bob@x.com', tagIds: [1, 4] }, // East but no Customer group: not a recipient
    { email: 'carol@x.com', tagIds: [1, 3, 4] },
  ]

  it('plans one message per tag with the intersections (E8)', () => {
    const plan = planBatch({
      contacts,
      tags,
      files: ['report_East.pdf', 'notes_East.pdf', 'quarter_region_West.pdf', 'README'],
      recipientGroupTagIds: [3],
      ccGroupTagIds: [4],
      commonAttachments: ['/abs/common.txt'],
    })
    expect(plan.messages).toEqual([
      {
        attachmentTag: 'East',
        to: ['alice@x.com', 'carol@x.com'],
        // carol is already in to; only bob remains for the cc group.
        cc: ['bob@x.com'],
        tagAttachments: ['report_East.pdf', 'notes_East.pdf'],
        commonAttachments: ['/abs/common.txt'],
      },
    ])
    expect(plan.ignoredFiles).toEqual(['README'])
    expect(plan.skippedTags).toEqual([{ attachmentTag: 'West', reason: SKIPPED_TAG_REASON }])
    expect(plan.messages).toHaveLength(1)
  })

  it('drops cc members already in to, case-insensitively (E9)', () => {
    const plan = planBatch({
      contacts: [
        { email: 'A@x.com', tagIds: [1, 3] },
        { email: 'a@x.com', tagIds: [1, 4] }, // same address, cc group: dropped from cc
        { email: 'b@x.com', tagIds: [1, 3, 4] },
      ],
      tags,
      files: ['f_East.pdf'],
      recipientGroupTagIds: [3],
      ccGroupTagIds: [4],
      commonAttachments: [],
    })
    expect(plan.messages[0]?.to).toEqual(['A@x.com', 'b@x.com'])
    expect(plan.messages[0]?.cc).toEqual([])
  })

  it('matches tag names case-insensitively and keeps the parsed spelling', () => {
    const plan = planBatch({
      contacts: [{ email: 'a@x.com', tagIds: [1] }],
      tags: [{ id: 1, name: 'EAST' }],
      files: ['report_east.pdf'],
      recipientGroupTagIds: [1],
      ccGroupTagIds: [],
      commonAttachments: [],
    })
    expect(plan.messages[0]?.attachmentTag).toBe('east')
    expect(plan.messages[0]?.to).toEqual(['a@x.com'])
  })

  it('skips tags with no primary recipients and ignores unparsable files (edge 24)', () => {
    const plan = planBatch({
      contacts: [],
      tags,
      files: ['quarter_Empty.pdf', 'README'],
      recipientGroupTagIds: [3],
      ccGroupTagIds: [],
      commonAttachments: [],
    })
    expect(plan.messages).toEqual([])
    expect(plan.skippedTags).toEqual([{ attachmentTag: 'Empty', reason: SKIPPED_TAG_REASON }])
    expect(plan.ignoredFiles).toEqual(['README'])
  })

  it('skips every tag when the group set is empty (edge 23)', () => {
    const plan = planBatch({
      contacts: [{ email: 'a@x.com', tagIds: [1] }],
      tags: [{ id: 1, name: 'East' }],
      files: ['f_East.pdf'],
      recipientGroupTagIds: [],
      ccGroupTagIds: [],
      commonAttachments: [],
    })
    expect(plan.messages).toEqual([])
    expect(plan.skippedTags).toEqual([{ attachmentTag: 'East', reason: SKIPPED_TAG_REASON }])
  })

  it('keeps deterministic order: tags in file-name order of first appearance', () => {
    const plan = planBatch({
      contacts: [
        { email: 'a@x.com', tagIds: [1] },
        { email: 'b@x.com', tagIds: [2] },
      ],
      tags: [
        { id: 1, name: 'West' },
        { id: 2, name: 'East' },
      ],
      files: ['b_East.pdf', 'a_West.pdf', 'c_East.pdf'],
      recipientGroupTagIds: [1, 2],
      ccGroupTagIds: [],
      commonAttachments: [],
    })
    expect(plan.messages.map((message) => message.attachmentTag)).toEqual(['East', 'West'])
    expect(plan.messages[0]?.tagAttachments).toEqual(['b_East.pdf', 'c_East.pdf'])
    expect(plan.messages[1]?.tagAttachments).toEqual(['a_West.pdf'])
  })
})

describe('planSingle (R18)', () => {
  it('plans one message with normalised recipients and cc minus to (E9)', () => {
    const messages = planSingle({
      ...template,
      to: ['b@x', ' A@x ', 'a@x'],
      cc: ['B@x', 'c@x'],
      bcc: [' d@x '],
      attachments: ['/abs/a.pdf'],
    })
    expect(messages).toEqual([
      {
        group: 'Message 1',
        to: ['A@x', 'b@x'],
        cc: ['c@x'],
        bcc: ['d@x'],
        subject: 'Quarterly',
        text: 'Report',
        html: '<b>Report</b>',
        attachments: ['/abs/a.pdf'],
      },
    ])
  })

  it('copies the inputs without aliasing the caller arrays', () => {
    const to = ['a@x']
    const attachments = ['/abs/a.pdf']
    const [message] = planSingle({ ...template, to, attachments })
    to.push('mutated@x')
    attachments.push('/abs/b.pdf')
    expect(message?.to).toEqual(['a@x'])
    expect(message?.attachments).toEqual(['/abs/a.pdf'])
  })
})

describe('planByTags (R18)', () => {
  const contacts = [
    { email: 'CAROL@x.com', tagIds: [1, 2] },
    { email: 'a@x.com', tagIds: [1] },
    { email: 'a@x.com', tagIds: [1] }, // duplicate address: one message
    { email: 'nobody@x.com', tagIds: [2] }, // not in the tag set
  ]

  it('plans one private message per distinct member with the template preserved', () => {
    const messages = planByTags({
      ...template,
      cc: ['cc@x.com'],
      bcc: ['bcc@x.com'],
      attachments: ['/abs/a.pdf'],
      contacts,
      recipientTagIds: [1],
    })
    // Members come out in the normalised (case-insensitive) address order.
    expect(messages.map((message) => message.group)).toEqual(['Message 1', 'Message 2'])
    expect(messages[0]).toMatchObject({ to: ['a@x.com'], cc: ['cc@x.com'], bcc: ['bcc@x.com'] })
    expect(messages[1]).toMatchObject({ to: ['CAROL@x.com'], attachments: ['/abs/a.pdf'] })
  })

  it('matches any of the recipient tags', () => {
    const messages = planByTags({ ...template, contacts, recipientTagIds: [1, 2] })
    expect(messages.map((message) => message.to[0])).toEqual(['CAROL@x.com', 'a@x.com', 'nobody@x.com'].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1))
  })

  it('plans zero messages for empty tag ids or no members', () => {
    expect(planByTags({ ...template, contacts, recipientTagIds: [] })).toEqual([])
    expect(planByTags({ ...template, contacts: [], recipientTagIds: [1] })).toEqual([])
  })
})
