import { describe, expect, it } from 'vitest';
import { failedSendRetry } from './TxDetailWidget';

const me = '0x1111111111111111111111111111111111111111';
const them = '0x2222222222222222222222222222222222222222';
const token = '0x3333333333333333333333333333333333333333';

describe('failed send retry', () => {
  it('fills token, recipient, exact amount and chain for a failed native send', () => {
    const tx = { status: 'error', from: { hash: me }, to: { hash: them }, value: '1500000000000000001', raw_input: '0x' };
    expect(failedSendRetry(tx, me, '125')).toEqual({ token: 'pax', to: them, amount: '1.500000000000000001', chain: '125' });
  });

  it('fills token and recipient only for a failed token send', () => {
    const tx = {
      status: 'error',
      from: { hash: me },
      to: { hash: token },
      value: '0',
      raw_input: '0xa9059cbb',
      decoded_input: { method_call: 'transfer(address to, uint256 value)', parameters: [{ value: them }, { value: '7' }] },
    };
    expect(failedSendRetry(tx, me, '125')).toEqual({ token, to: them, chain: '125' });
  });

  it('offers nothing for a confirmed send, another sender or another failed kind', () => {
    const native = { from: { hash: me }, to: { hash: them }, value: '1', raw_input: '0x' };
    expect(failedSendRetry({ ...native, status: 'ok' }, me, '125')).toBeNull();
    expect(failedSendRetry({ ...native, status: 'error', from: { hash: them } }, me, '125')).toBeNull();
    expect(
      failedSendRetry({ ...native, status: 'error', value: '0', raw_input: '0x12345678', decoded_input: { method_call: 'swap()' } }, me, '125')
    ).toBeNull();
  });
});
