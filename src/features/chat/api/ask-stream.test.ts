import { afterEach, describe, expect, it, vi } from 'vitest';
import { tokenStorage } from '../../../common/api/token-storage.ts';
import { headersOf, mockApi } from '../../../testing/mock-api.ts';
import { askStream } from './ask-stream.ts';

afterEach(() => vi.unstubAllGlobals());

function responseFromPieces(pieces: Uint8Array[]) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const piece of pieces) controller.enqueue(piece);
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}

async function collect(stream: AsyncGenerator<unknown>) {
  const events = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe('askStream', () => {
  it('refreshes an expired access token before starting the stream', async () => {
    tokenStorage.set({ access: 'old', refresh: 'refresh' });
    const bytes = new TextEncoder().encode(
      'event: error\ndata: {"detail":"Unavailable"}\n\n',
    );
    const fetch = mockApi({
      'POST /api/ask/stream': (init) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer new'
          ? responseFromPieces([bytes])
          : { status: 401, body: { detail: 'Unauthorized' } },
      'POST /api/auth/refresh': { status: 200, body: { access: 'new' } },
    });

    const events = await collect(
      askStream('Question', 7, new AbortController().signal),
    );

    expect(events).toEqual([{ type: 'error', detail: 'Unavailable' }]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(headersOf(fetch, 2).Accept).toBe('text/event-stream');
  });

  it('handles events and Unicode split across network chunks', async () => {
    const answer = {
      id: 4,
      question: 'Policy?',
      answer: 'café',
      model: 'gemini',
      citations: [],
    };
    const body =
      `event: delta\r\ndata: ${JSON.stringify({ text: 'café' })}\r\n\r\n` +
      `event: done\r\ndata: ${JSON.stringify(answer)}\r\n\r\n`;
    const bytes = new TextEncoder().encode(body);
    const pieces = Array.from(bytes, (_, index) =>
      bytes.slice(index, index + 1),
    );
    const fetch = mockApi({
      'POST /api/ask/stream': () => responseFromPieces(pieces),
    });

    const events = await collect(
      askStream('Policy?', 7, new AbortController().signal),
    );

    expect(events).toEqual([
      { type: 'delta', text: 'café' },
      { type: 'done', answer },
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({
      question: 'Policy?',
      conversation_id: 7,
    });
  });

  it('rejects a truncated event', async () => {
    const bytes = new TextEncoder().encode(
      'event: delta\ndata: {"text":"partial"}',
    );
    mockApi({ 'POST /api/ask/stream': () => responseFromPieces([bytes]) });

    await expect(
      collect(askStream('Question', 7, new AbortController().signal)),
    ).rejects.toThrow('Incomplete stream event.');
  });

  it('ignores keep-alive comments and continues reading events', async () => {
    const bytes = new TextEncoder().encode(
      ': keep-alive\n\nevent: delta\ndata: {"text":"Hello"}\n\n',
    );
    mockApi({ 'POST /api/ask/stream': () => responseFromPieces([bytes]) });

    await expect(
      collect(askStream('Question', 7, new AbortController().signal)),
    ).resolves.toEqual([{ type: 'delta', text: 'Hello' }]);
  });

  it.each([
    'event: delta\ndata: null\n\n',
    'event: delta\ndata: {"text":7}\n\n',
    'event: done\ndata: {"id":4}\n\n',
    'event: unexpected\ndata: {}\n\n',
  ])('rejects malformed or unrecognized stream data', async (body) => {
    const bytes = new TextEncoder().encode(body);
    mockApi({ 'POST /api/ask/stream': () => responseFromPieces([bytes]) });

    await expect(
      collect(askStream('Question', 7, new AbortController().signal)),
    ).rejects.toThrow('Invalid stream event.');
  });

  it('cancels the body when the caller stops reading', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('event: delta\ndata: {"text":"first"}\n\n'),
        );
      },
      cancel,
    });
    mockApi({ 'POST /api/ask/stream': () => new Response(body) });

    const events = askStream('Question', 7, new AbortController().signal);
    expect((await events.next()).value).toEqual({
      type: 'delta',
      text: 'first',
    });
    await events.return(undefined);

    expect(cancel).toHaveBeenCalledOnce();
  });
});
