import type { EditableQuestionFields } from './types'

/** Import the PNG before saving this example. All image references use the same stored asset. */
export const EXAMPLE_ASSET_ID = '30e8138a66caf926775ce817956761ca9141e938b3335f18cff0bc5d5d937d68'
export const EXAMPLE_IMAGE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABqCAAAAAAe1wUjAAAB4UlEQVR42u3aW24EIQxE0VoQ+99eokSKMpl0N5hbBj7MBnzUDx5l9HH4UAELWMACFrCABSxgMrC1s4GtpQo9wHYwsLVcoQX4kSgU/0O+cHlC8T/425YmdAHThMK+n3kwSegDJgmFfb8rSYpQ2Pey1GUIrcAMobDvz2bBLzQD/UJh39t2yy0U9r3vB81CP9AsFPb931FbhcK+iy2/U5gCdAqFfZeHJp8wCegTCvtujp0uobDv7lxsEuYBTUJh332yYBFmAi1CYd9TNmMQCvsewyMuTAZyobCvE79RYTqQCoV93QCTCYV9/YQVCVcAkVDYN5JRA+EaIBAK+8ZS/umYWNg32IaYFS4Dzr5mYd94I2dKuBI4JRT2RVphE0JhX6hXFxcuBsaFwr5gtzMqXA6MCoV94X5xTCjsize0Q8IdwJBQ2DdzJSAg3AMMCIV9c5cqhoXCvslbH6PCbcBRobBv+t7MmHAjcEwoXn3+xDYiFC8ODr0Dwr3AAaF4bRS9dIXipVl61RNuB/aE4pVphvosPAD4LBQv3F6GXyj+YDjwSWgBZq4p4l+WA3gvPAV4K5QjcMlcU+TIWzLXlIOA10LxudcGvBQeBbwSqjf1Lh+nA+fSrY2jgAUsYAELWMACFvBxfAJDNGanK41EYwAAAABJRU5ErkJggg=='

export const EXAMPLE_QUESTION: EditableQuestionFields = {
  stem: {
    schema: 1,
    doc: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [
          { type: 'text', text: '阅读图形', marks: [{ type: 'bold' }] },
          { type: 'text', text: '，设底边为 ', marks: [{ type: 'italic' }] },
          { type: 'mathInline', attrs: { latex: 'b=8' } },
          { type: 'text', text: '，高为 ', marks: [{ type: 'underline' }] },
          { type: 'mathInline', attrs: { latex: 'h=5' } },
          { type: 'hardBreak' },
          { type: 'text', text: '将面积记作 S' },
          { type: 'text', text: '1', marks: [{ type: 'subscript' }] },
          { type: 'text', text: '，结果为 ' },
          { type: 'blank', attrs: { length: 6 } },
          { type: 'text', text: ' cm' },
          { type: 'text', text: '2', marks: [{ type: 'superscript' }] }
        ] },
        { type: 'image', attrs: { assetId: EXAMPLE_ASSET_ID, width: 160 } },
        { type: 'mathBlock', attrs: { latex: 'S_1=\\frac{1}{2}bh' } },
        { type: 'table', content: [{ type: 'tableRow', content: [
          { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: null }, content: [
            { type: 'paragraph', content: [{ type: 'text', text: '底边（cm）' }] }
          ] },
          { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [
            { type: 'paragraph', content: [{ type: 'text', text: '8' }] }
          ] }
        ] }] },
        { type: 'subQuestions', content: [
          { type: 'subQuestion', content: [
            { type: 'paragraph', content: [{ type: 'text', text: '写出三角形面积的计算过程。' }] }
          ] },
          { type: 'subQuestion', content: [
            { type: 'paragraph', content: [{ type: 'text', text: '底边不变，高扩大为原来的 2 倍，面积是多少平方厘米？' }] },
            { type: 'choices', content: [
              { type: 'choice', content: [{ type: 'paragraph', content: [{ type: 'text', text: '20' }] }] },
              { type: 'choice', content: [
                { type: 'mathBlock', attrs: { latex: '40' } },
                { type: 'image', attrs: { assetId: EXAMPLE_ASSET_ID, width: null } }
              ] }
            ] }
          ] }
        ] },
        { type: 'unrecognized', attrs: { assetId: EXAMPLE_ASSET_ID, note: '导入时保留的原图示例' } }
      ]
    }
  },
  answer: { schema: 1, doc: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '20；第二小问选 B。' }] }
  ] } },
  analysis: { schema: 1, doc: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '底边固定时，面积与高成正比。' }] }
  ] } },
  note: '用同底三角形比较面积。',
  grades: ['g7a', 'g7b'],
  type: 'solve',
  difficulty: 2,
  tags: ['三角形', '面积'],
  defaultScore: 4.5,
  sourceLabel: 'S2 示例题',
  answerStatus: 'confirmed'
}
