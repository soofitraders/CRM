/**
 * Checks the CSV formula-injection guard in lib/services/exportService.ts.
 *   npm run test:csv
 */
import assert from 'node:assert/strict'
import { exportToCSV, neutralizeFormula } from '../lib/services/exportService'

let passed = 0
const check = (name: string, fn: () => void) => {
  try {
    fn()
    passed++
    console.log(`PASS  ${name}`)
  } catch (e: any) {
    console.error(`FAIL  ${name}\n      ${e.message}`)
    process.exitCode = 1
  }
}

const cell = (v: unknown) => neutralizeFormula(v, v === null || v === undefined ? '' : String(v))

check('= formula text gets a leading quote', () => assert.equal(cell('=1+1'), "'=1+1"))
check('HYPERLINK formula gets a leading quote', () =>
  assert.equal(cell('=HYPERLINK("http://x","y")'), `'=HYPERLINK("http://x","y")`))
check('+ command text gets a leading quote', () => assert.equal(cell('+cmd|calc'), "'+cmd|calc"))
check('- formula text gets a leading quote', () => assert.equal(cell('-2+3'), "'-2+3"))
check('@ text gets a leading quote', () => assert.equal(cell('@SUM(1)'), "'@SUM(1)"))
check('leading tab gets a leading quote', () => assert.equal(cell('\t=1+1'), "'\t=1+1"))
check('leading carriage return gets a leading quote', () => assert.equal(cell('\r=1+1'), "'\r=1+1"))
check('+ with letters/symbols after digits still gets a quote', () => {
  assert.equal(cell('+1234567|cmd'), "'+1234567|cmd")
  assert.equal(cell('+971 50 abc'), "'+971 50 abc")
  assert.equal(cell('+1+1'), "'+1+1")
})
check('too-short + number with spaces still gets a quote', () => assert.equal(cell('+12 34'), "'+12 34"))
check('too-long + number with spaces still gets a quote', () =>
  assert.equal(cell('+1234 5678 9012 3456'), "'+1234 5678 9012 3456"))

check('phone with + and spaces is unchanged', () => assert.equal(cell('+971 50 123 4567'), '+971 50 123 4567'))
check('phone with + brackets and dashes is unchanged', () => assert.equal(cell('+971 (50) 123-4567'), '+971 (50) 123-4567'))
check('normal name is unchanged', () => assert.equal(cell('Salman Ahmed'), 'Salman Ahmed'))
check('text with = in the middle is unchanged', () => assert.equal(cell('a=b'), 'a=b'))
check('empty value is unchanged', () => assert.equal(cell(''), ''))
check('real negative number is unchanged', () => assert.equal(cell(-5), '-5'))
check('real positive number is unchanged', () => assert.equal(cell(2400), '2400'))
check('formatted negative amount string is unchanged', () => assert.equal(cell('-1,234.50'), '-1,234.50'))
check('date is unchanged', () => assert.equal(neutralizeFormula(new Date(), '2026-11-30 10:00'), '2026-11-30 10:00'))

check('full CSV: formulas neutralized, numbers and normal text intact', () => {
  const csv = exportToCSV(
    [
      { amount: -5, ref: '=HYPERLINK("http://x","y")', notes: '@SUM(1)', who: 'Salman' },
      { amount: 2400, ref: 'TRF-1', notes: 'normal', who: { name: '=evil()' } },
    ],
    [
      { key: 'amount', label: 'Amount' },
      { key: 'ref', label: 'Ref' },
      { key: 'notes', label: 'Notes' },
      { key: 'who', label: 'Who' },
    ] as any
  )
  const lines = csv.replace('﻿', '').split('\n')
  assert.equal(lines[0], 'Amount,Ref,Notes,Who')
  assert.equal(lines[1], `-5,"'=HYPERLINK(""http://x"",""y"")",'@SUM(1),Salman`)
  assert.equal(lines[2], "2400,TRF-1,normal,'=evil()")
})

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
