import { describe, expect, it } from 'vitest';
import { parseQRValue, readScanLink } from '../utils';

const base = 'https://preview.example.com/scan';

describe('scanner links', () => {
  it.each(['latihan', 'tugas'] as const)('preserves the explicit %s intent', type => {
    const url = `${base}?id=qa_pengurus&cs=QAPENGURUS&t=${type}`;
    expect(readScanLink(new URL(url))).toMatchObject({ nickname: 'qa_pengurus', type, raw: url });
    expect(parseQRValue(url)?.explicitType).toBe(type);
  });

  it('requires a complete card link and keeps untyped camera QR codes compatible', () => {
    expect(readScanLink(new URL(base))).toBeNull();
    expect(readScanLink(new URL(`${base}?id=qa_pengurus&t=tugas`))).toBeNull();
    expect(readScanLink(new URL(`${base}?id=qa_pengurus&cs=QAPENGURUS&t=unknown`))).toBeNull();
    expect(parseQRValue(`${base}?id=qa_pengurus&cs=QAPENGURUS`)).toMatchObject({ type: 'tugas', explicitType: null });
  });
});
