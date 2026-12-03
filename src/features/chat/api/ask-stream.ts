import { apiStream } from '../../../common/api/http-client.ts';
import type { AskAnswer } from '../types.ts';

export type AskStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; answer: AskAnswer }
  | { type: 'error'; detail: string };

function parseEvent(block: string): AskStreamEvent | null {
  let type = 'message';
  const data: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) type = line.slice(6).trim();
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length === 0) return null;
  const value: unknown = JSON.parse(data.join('\n'));
  if (!value || typeof value !== 'object')
    throw new Error('Invalid stream event.');
  if (type === 'delta' && 'text' in value && typeof value.text === 'string') {
    return { type, text: value.text };
  }
  if (
    type === 'error' &&
    'detail' in value &&
    typeof value.detail === 'string'
  ) {
    return { type, detail: value.detail };
  }
  if (
    type === 'done' &&
    'id' in value &&
    typeof value.id === 'number' &&
    'question' in value &&
    typeof value.question === 'string' &&
    'answer' in value &&
    typeof value.answer === 'string' &&
    'model' in value &&
    typeof value.model === 'string' &&
    'citations' in value &&
    Array.isArray(value.citations)
  ) {
    return { type, answer: value as AskAnswer };
  }
  throw new Error('Invalid stream event.');
}

export async function* askStream(
  question: string,
  conversationId: number,
  signal: AbortSignal,
): AsyncGenerator<AskStreamEvent> {
  const stream = await apiStream(
    '/api/ask/stream',
    { question, conversation_id: conversationId },
    signal,
  );
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        finished = true;
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      let separator = /\r?\n\r?\n/.exec(buffer);
      while (separator) {
        const event = parseEvent(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
        if (event) yield event;
        separator = /\r?\n\r?\n/.exec(buffer);
      }
      if (finished) break;
    }
    if (buffer.trim()) throw new Error('Incomplete stream event.');
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
