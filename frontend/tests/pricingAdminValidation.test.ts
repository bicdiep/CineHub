import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyPriceQuickDelta,
  formatPriceInputDisplay,
  MAX_TICKET_PRICE,
  normalizePriceInputForValidation,
  parseValidPriceInput,
  validateBatchPriceDrafts,
  validatePriceDraft,
} from '../src/features/admin/pricingValidation.js';

const EMPTY_PRICE_ERR = 'Vui lòng nhập giá vé (không được để trống).';
const INVALID_FORMAT_ERR =
  'Giá vé phải là số nguyên không âm (chỉ nhập chữ số, không dùng số âm hay ký tự).';
const OUT_OF_RANGE_ERR = 'Giá vé phải từ 0 đến 100.000.000 đ.';

test('BUG-H1 / TC-UC18-03: negative inputs are preserved verbatim and rejected (never stripped to positive)', () => {
  for (const raw of ['-1', '-50000', '-0', '-95.000', '-1.200.000', ' -1 ']) {
    assert.equal(normalizePriceInputForValidation(raw), raw.trim());
    assert.equal(parseValidPriceInput(raw), null);
    assert.equal(formatPriceInputDisplay(raw), raw);

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: '',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, false);
    assert.equal(res.priceError, INVALID_FORMAT_ERR);
    assert.equal(res.parsedPrice, undefined);
  }
});

test('BUG-H1 / TC-UC18-04: decimals, malformed dot strings, letters, and foreign separators are rejected without mutating text', () => {
  const invalidSamples = [
    'abc',
    '12abc',
    '100.5',
    '1.23',
    '0.000',
    '0.500',
    '095.000',
    '1234.567',
    '1.23.456',
    '1..000',
    '.000',
    '100.',
    '95,000',
    '95 000',
    '+95000',
    '1e5',
  ];

  for (const raw of invalidSamples) {
    assert.equal(parseValidPriceInput(raw), null, `expected null for ${raw}`);
    assert.equal(formatPriceInputDisplay(raw), raw, `display must not rewrite ${raw}`);

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: '',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, false, `expected invalid for ${raw}`);
    assert.equal(res.priceError, INVALID_FORMAT_ERR, `wrong error message for ${raw}`);
    assert.equal(res.parsedPrice, undefined);
  }
});

test('UC18 A1: empty and whitespace-only price inputs are rejected with Vietnamese empty-field message', () => {
  for (const raw of ['', '   ', '\t\n']) {
    assert.equal(parseValidPriceInput(raw), null);
    assert.equal(formatPriceInputDisplay(raw), raw);

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: '',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, false);
    assert.equal(res.priceError, EMPTY_PRICE_ERR);
    assert.equal(res.parsedPrice, undefined);
  }
});

test('TC-UC18-05: zero price (0 and 000) is accepted as 0 VND and formats cleanly to "0"', () => {
  for (const raw of ['0', '000', ' 0 ']) {
    assert.equal(parseValidPriceInput(raw), 0);
    assert.equal(formatPriceInputDisplay(raw), '0');

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: 'Vé miễn phí sự kiện',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, true);
    assert.equal(res.priceError, undefined);
    assert.equal(res.parsedPrice, 0);
    assert.equal(res.parsedDescription, 'Vé miễn phí sự kiện');
  }
});

test('UC18 Basic: accepts plain and VN thousands-grouped integers and formats display consistently', () => {
  const validCases: Array<[string, number, string]> = [
    ['1', 1, '1'],
    ['95000', 95_000, '95.000'],
    [' 95000 ', 95_000, '95.000'],
    ['95.000', 95_000, '95.000'],
    [' 95.000 ', 95_000, '95.000'],
    ['1.200.000', 1_200_000, '1.200.000'],
    ['100000000', MAX_TICKET_PRICE, '100.000.000'],
    ['100.000.000', MAX_TICKET_PRICE, '100.000.000'],
  ];

  for (const [raw, expectedNum, expectedDisplay] of validCases) {
    assert.equal(parseValidPriceInput(raw), expectedNum);
    assert.equal(formatPriceInputDisplay(raw), expectedDisplay);

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: '  ',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, true, `expected valid for ${raw}`);
    assert.equal(res.priceError, undefined);
    assert.equal(res.parsedPrice, expectedNum);
    assert.equal(res.parsedDescription, null);
  }
});

test('UC18 boundary: values above 100.000.000 and huge integers are rejected without mutating text', () => {
  for (const raw of ['100000001', '100.000.001', '99999999999999999999', '999.999.999.999.999']) {
    assert.equal(parseValidPriceInput(raw), null);
    assert.equal(formatPriceInputDisplay(raw), raw);

    const res = validatePriceDraft({
      priceInput: raw,
      descriptionInput: '',
      effectiveMode: 'IMMEDIATE',
      effectiveLocal: '',
    });
    assert.equal(res.valid, false);
    assert.equal(res.priceError, OUT_OF_RANGE_ERR);
    assert.equal(res.parsedPrice, undefined);
  }
});

test('UC18 quick delta supports VN-grouped inputs, clamps down to 0, and caps at MAX_TICKET_PRICE', () => {
  assert.equal(applyPriceQuickDelta('95.000', '90000', 10_000), '105.000');
  assert.equal(applyPriceQuickDelta('5.000', '90000', -10_000), '0');
  assert.equal(applyPriceQuickDelta('-50000', '90000', 10_000), '100.000');
  assert.equal(applyPriceQuickDelta('100.000.000', '90000', 50_000), '100.000.000');
});

test('BUG-H1 batch modal: valid rows produce atomic payload including 0 VND and VN-grouped prices', () => {
  const fixedNow = Date.parse('2026-12-13T10:00:00+07:00');
  const res = validateBatchPriceDrafts({
    drafts: [
      { seatType: 'STANDARD', priceInput: '95.000', descriptionInput: 'Ghế thường' },
      { seatType: 'VIP', priceInput: '120000', descriptionInput: '' },
      { seatType: 'COUPLE', priceInput: '0', descriptionInput: 'Khuyến mãi' },
    ],
    effectiveMode: 'SCHEDULED',
    effectiveLocal: '2026-12-14T08:30',
    nowMs: fixedNow,
  });

  assert.equal(res.valid, true);
  assert.deepEqual(res.rowErrors, {});
  assert.equal(res.effectiveFromError, undefined);
  assert.equal(res.effectiveFromIso, '2026-12-14T08:30:00+07:00');
  assert.deepEqual(res.payloadPrices, [
    { seatType: 'STANDARD', price: 95_000, description: 'Ghế thường' },
    { seatType: 'VIP', price: 120_000, description: null },
    { seatType: 'COUPLE', price: 0, description: 'Khuyến mãi' },
  ]);
});

test('BUG-H1 batch modal: any invalid row (-1, -50000, 1.23, abc, empty, huge) blocks entire submission atomically', () => {
  const res = validateBatchPriceDrafts({
    drafts: [
      { seatType: 'STANDARD', priceInput: '-1', descriptionInput: '' },
      { seatType: 'VIP', priceInput: '1.23', descriptionInput: '' },
      { seatType: 'COUPLE', priceInput: '99999999999999999999', descriptionInput: '' },
    ],
    effectiveMode: 'IMMEDIATE',
    effectiveLocal: '',
  });

  assert.equal(res.valid, false);
  assert.deepEqual(res.payloadPrices, []);
  assert.equal(res.rowErrors.STANDARD?.price, INVALID_FORMAT_ERR);
  assert.equal(res.rowErrors.VIP?.price, INVALID_FORMAT_ERR);
  assert.equal(res.rowErrors.COUPLE?.price, OUT_OF_RANGE_ERR);

  const singleBadRow = validateBatchPriceDrafts({
    drafts: [
      { seatType: 'STANDARD', priceInput: '95.000', descriptionInput: '' },
      { seatType: 'VIP', priceInput: 'abc', descriptionInput: '' },
      { seatType: 'COUPLE', priceInput: '', descriptionInput: '' },
    ],
    effectiveMode: 'IMMEDIATE',
    effectiveLocal: '',
  });

  assert.equal(singleBadRow.valid, false);
  assert.deepEqual(singleBadRow.payloadPrices, []);
  assert.equal(singleBadRow.rowErrors.STANDARD, undefined);
  assert.equal(singleBadRow.rowErrors.VIP?.price, INVALID_FORMAT_ERR);
  assert.equal(singleBadRow.rowErrors.COUPLE?.price, EMPTY_PRICE_ERR);
});

test('UC18 single & batch modals: reject invalid scheduled dates and invalid descriptions', () => {
  const fixedNow = Date.parse('2026-12-13T10:00:00+07:00');

  const pastDate = validatePriceDraft({
    priceInput: '95.000',
    descriptionInput: '',
    effectiveMode: 'SCHEDULED',
    effectiveLocal: '2026-12-13T09:50',
    nowMs: fixedNow,
  });
  assert.equal(pastDate.valid, false);
  assert.match(pastDate.effectiveFromError ?? '', /quá khứ/);

  const rolloverDate = validatePriceDraft({
    priceInput: '95.000',
    descriptionInput: '',
    effectiveMode: 'SCHEDULED',
    effectiveLocal: '2026-02-30T10:00',
    nowMs: fixedNow,
  });
  assert.equal(rolloverDate.valid, false);
  assert.match(rolloverDate.effectiveFromError ?? '', /hợp lệ/);

  const badDesc = validatePriceDraft({
    priceInput: '95.000',
    descriptionInput: 'a'.repeat(501),
    effectiveMode: 'IMMEDIATE',
    effectiveLocal: '',
  });
  assert.equal(badDesc.valid, false);
  assert.match(badDesc.descriptionError ?? '', /500/);

  const batchBadDate = validateBatchPriceDrafts({
    drafts: [
      { seatType: 'STANDARD', priceInput: '90.000', descriptionInput: '' },
      { seatType: 'VIP', priceInput: '120.000', descriptionInput: '' },
      { seatType: 'COUPLE', priceInput: '200.000', descriptionInput: '' },
    ],
    effectiveMode: 'SCHEDULED',
    effectiveLocal: '2026-12-13T09:00',
    nowMs: fixedNow,
  });
  assert.equal(batchBadDate.valid, false);
  assert.deepEqual(batchBadDate.payloadPrices, []);
  assert.match(batchBadDate.effectiveFromError ?? '', /quá khứ/);
});
