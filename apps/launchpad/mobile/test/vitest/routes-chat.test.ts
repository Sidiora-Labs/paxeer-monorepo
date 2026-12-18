import { createServer, type IncomingHttpHeaders } from 'node:http';
import { expect, test } from 'vitest';
import {
  SdkClient,
  type V2ContractTypes,
} from '../../../../../sdk/launchpad/packages/sdk/src/index.ts';
import { conversationHistory, sendDirectMessage } from '../../src/runtime/chat-session.ts';
import { chatRoutes } from '../../src/runtime/routes/chat.ts';

const roomId = '123e4567-e89b-42d3-a456-426614174001';
const clientMessageId = '123e4567-e89b-42d3-a456-426614174002';
const peer = `0x${'ab'.repeat(20)}`;
const conversationResponse = {
  conversations: [
    {
      id: roomId,
      peer,
      last_message_at: 1767225600,
      unread_count: 2,
      read_sequence: '3',
      muted: false,
    },
    {
      id: '123e4567-e89b-42d3-a456-426614174003',
      peer: `0x${'cd'.repeat(20)}`,
      last_message_at: null,
      unread_count: 0,
      read_sequence: '0',
      muted: true,
    },
  ],
} satisfies V2ContractTypes['ConnectedChatConversationsResponse'];
const messagesResponse = {
  messages: [],
  next_cursor: '',
  read_through_sequence: '0',
  reset_required: false,
} satisfies V2ContractTypes['ConnectedFanoutHistoryPage'];

async function chatServer() {
  const requests: {
    method: string | undefined;
    path: string | undefined;
    headers: IncomingHttpHeaders;
    body: string;
  }[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      requests.push({
        method: request.method,
        path: request.url,
        headers: request.headers,
        body,
      });
      const payload =
        request.method === 'GET' && request.url === '/v2/chat/conversations'
          ? conversationResponse
          : request.method === 'GET' &&
              request.url === `/v2/chat/history?conversation_id=${roomId}&limit=50`
            ? messagesResponse
            : request.method === 'POST' && request.url === '/v2/stream/tickets'
              ? { code: 'UNAVAILABLE' }
              : undefined;
      const status = request.method === 'POST' ? 403 : payload ? 200 : 404;
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(payload ?? { error: 'Unknown route' }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const bound = server.address();
  if (!bound || typeof bound === 'string')
    throw new Error('Loopback port missing');
  const local = `http://127.0.0.1:${bound.port}`;
  const origin = 'https://mobile.example.com';
  const streamOrigin = 'wss://mobile.example.com';
  const sdk = new SdkClient({
    apiOrigin: origin,
    identityOrigin: origin,
    mediaOrigin: origin,
    streamOrigin,
    approvedStreamOrigins: [streamOrigin],
    production: false,
    session: {
      mode: 'cookie',
      applicationOrigin: origin,
      csrfToken: () => 'chat-csrf',
    },
  }, (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.origin).toBe(origin);
    return fetch(local + url.pathname + url.search, init);
  });
  return {
    sdk,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

async function chatReadsUseServedRoutes() {
  const server = await chatServer();
  try {
    const signal = new AbortController().signal;
    expect(await chatRoutes.conversations(server.sdk, signal)).toEqual({
      data: {
        items: conversationResponse.conversations.map((conversation) => ({
          conversationId: conversation.id,
          peer: conversation.peer,
          lastMessageAt: conversation.last_message_at,
          unreadCount: conversation.unread_count,
          readSequence: conversation.read_sequence,
          muted: conversation.muted,
        })),
      },
    });
    expect(await conversationHistory(server.sdk, roomId, signal)).toEqual(
      messagesResponse,
    );
    expect(
      server.requests.map(({ method, path, body, headers }) => ({
        method,
        path,
        body,
        csrf: headers['x-csrf-token'],
      })),
    ).toEqual([
      {
        method: 'GET',
        path: '/v2/chat/conversations',
        body: '',
        csrf: undefined,
      },
      {
        method: 'GET',
        path: `/v2/chat/history?conversation_id=${roomId}&limit=50`,
        body: '',
        csrf: undefined,
      },
    ]);
    await expect(
      conversationHistory(server.sdk, '../invalid', signal),
    ).rejects.toThrow('Invalid IF_CONNECTED_CHAT_HISTORY query');
    await expect(
      chatRoutes.conversations(server.sdk, AbortSignal.abort()),
    ).rejects.toThrow();
    await expect(
      conversationHistory(server.sdk, roomId, AbortSignal.abort()),
    ).rejects.toThrow();
    expect(server.requests).toHaveLength(2);
  } finally {
    await server.close();
  }
}

async function chatSendRequiresStreamAuthorization() {
  const server = await chatServer();
  try {
    const signal = new AbortController().signal;
    const wallet = `0x${'cd'.repeat(20)}`;
    const send = (id: string, abort: AbortSignal) =>
      sendDirectMessage(server.sdk, wallet, roomId, peer, 'Hello', id, abort);
    await expect(send(clientMessageId, signal)).rejects.toThrow();
    expect(server.requests).toHaveLength(1);
    const [request] = server.requests;
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/v2/stream/tickets');
    expect(JSON.parse(request.body)).toMatchObject({
      topics: [`private.chat.${wallet}`],
      endpoint: '/v2/stream',
    });
    expect(request.headers['x-csrf-token']).toBe('chat-csrf');
    await expect(send('invalid-client-message-id', signal)).rejects.toThrow(
      'Invalid v2 contract MessageSendBody',
    );
    await expect(send(clientMessageId, AbortSignal.abort())).rejects.toThrow();
    expect(server.requests).toHaveLength(1);
  } finally {
    await server.close();
  }
}

test(chatReadsUseServedRoutes, chatReadsUseServedRoutes);
test(chatSendRequiresStreamAuthorization, chatSendRequiresStreamAuthorization);
