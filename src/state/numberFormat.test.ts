import { test } from 'node:test'
import assert from 'node:assert/strict'
import { editText, formatTyping, parseTyped, separatorsFor } from '../lib/numberFormat.ts'

const typed = (raw: string, caret = raw.length, o: Partial<{ decimals: number; grouping: boolean; negative: boolean }> = {}) =>
  formatTyping(raw, caret, { decimals: 0, grouping: true, negative: false, ...o })

test('groups digits while typing, one keystroke at a time', () => {
  let s = ''
  const seen: string[] = []
  for (const ch of '1234567') { s = typed(s + ch).text; seen.push(s) }
  assert.deepEqual(seen, ['1', '12', '123', '1,234', '12,345', '123,456', '1,234,567'])
})

test('pasting or retyping an already formatted number is idempotent; stray characters are dropped', () => {
  assert.equal(typed('1,234,567').text, '1,234,567')
  assert.equal(typed('S$ 2 500 000').text, '2,500,000')
  assert.equal(typed('abc').text, '')
  assert.equal(typed('007').text, '7')
  assert.equal(typed('0').text, '0')
})

test('decimals: one point, capped length, a lone leading point becomes 0.', () => {
  assert.equal(typed('1234.5', 6, { decimals: 2 }).text, '1,234.5')
  assert.equal(typed('1234.567', 8, { decimals: 2 }).text, '1,234.56')
  assert.equal(typed('1.2.3', 5, { decimals: 2 }).text, '1.23')
  assert.equal(typed('.', 1, { decimals: 2 }).text, '0.')
  assert.equal(typed('1.5', 3, { decimals: 0 }).text, '15', 'no decimals allowed: the point is dropped')
  assert.equal(typed('12.', 3, { decimals: 1 }).text, '12.')
})

test('no grouping for years and the like', () => {
  assert.equal(typed('1985', 4, { grouping: false }).text, '1985')
})

test('negatives only when allowed, and a lone minus survives while typing', () => {
  assert.equal(typed('-1234', 5, { negative: true }).text, '-1,234')
  assert.equal(typed('-', 1, { negative: true }).text, '-')
  assert.equal(typed('-1234', 5).text, '1,234')
})

test('the caret stays after the same digit when commas appear or disappear', () => {
  // typing the 4th digit at the end: "123" + "4"
  assert.deepEqual(typed('1234'), { text: '1,234', caret: 5 })
  // typing a digit in the middle: "1,234" with a 9 inserted after the "1" -> "19,234"
  assert.deepEqual(typed('19,234', 2), { text: '19,234', caret: 2 })
  // inserting in the middle that triggers a new comma: "99,999" + 1 after the first 9 -> "919,999"? digits 9,1,9,9,9,9 -> 919,999
  assert.deepEqual(typed('91,9999', 2), { text: '919,999', caret: 2 })
  // deleting a comma with backspace: caret sits just after the first digit group, formatting puts it back
  assert.deepEqual(typed('1234', 1), { text: '1,234', caret: 1 })
  // caret at the very start
  assert.equal(typed('5,000', 0).caret, 0)
})

test('editText and parseTyped round-trip', () => {
  assert.equal(editText(1_000_000, 0, true), '1,000,000')
  assert.equal(editText(5.5, 2, true), '5.5')
  assert.equal(editText(5, 2, true), '5')
  assert.equal(editText(1234.56, 2, true), '1,234.56')
  assert.equal(editText(1985, 0, false), '1985')
  assert.equal(editText(-2500, 0, true), '-2,500')
  assert.equal(parseTyped('1,234,567'), 1234567)
  assert.equal(parseTyped('12.5'), 12.5)
  assert.equal(parseTyped('-3,000'), -3000)
  assert.ok(Number.isNaN(parseTyped('')))
})

test('other languages: their own separators, typed and parsed back', () => {
  const de = separatorsFor('de')
  assert.deepEqual(de, { group: '.', decimal: ',', indian: false })
  assert.equal(formatTyping('1234567', 7, { decimals: 0, grouping: true, negative: false, separators: de }).text, '1.234.567')
  assert.equal(formatTyping('1234,5', 6, { decimals: 2, grouping: true, negative: false, separators: de }).text, '1.234,5')
  assert.equal(parseTyped('1.234,5', de), 1234.5)
  assert.equal(editText(1234.5, 2, true, de), '1.234,5')
  const fr = separatorsFor('fr')
  assert.equal(parseTyped(editText(2500.25, 2, true, fr), fr), 2500.25)
  assert.equal(formatTyping('12.5', 4, { decimals: 1, grouping: true, negative: false, separators: fr }).text, '12,5', 'a typed point is a decimal mark where it is not the grouping')
  const hi = separatorsFor('hi')
  assert.equal(hi.indian, true)
  assert.equal(editText(1234567, 0, true, hi), '12,34,567')
  assert.equal(parseTyped('12,34,567', hi), 1234567)
})
