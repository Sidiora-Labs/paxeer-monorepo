import { expect, test, vi } from 'vitest';
import { contactSendItems } from './palette';

test('each contact becomes one send item that opens the send flow with the contact as recipient', () => {
  const address = `0x${'12'.repeat(20)}`;
  const items = contactSendItems([{ id: 'c1', name: 'Ada', address }], { paletteSendTo: 'Send to {name}' });
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ id: 'send-to-c1', group: 'contacts', title: 'Send to Ada', hint: '0x1212…1212' });
  const navigate = vi.fn();
  items[0].run({ navigate } as never);
  expect(navigate).toHaveBeenCalledWith({ screen: 'send', to: address });
});

test('no contacts, no items', () => {
  expect(contactSendItems([], { paletteSendTo: 'Send to {name}' })).toEqual([]);
});
