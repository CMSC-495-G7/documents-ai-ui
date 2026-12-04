import type { Responder, ToolCall } from '@radixp0int/ai-chat-kit/chat';
import { askStream } from '../api/ask-stream.ts';
import { toSources } from './to-sources.ts';
import { ApiError } from '../../../common/api/http-client.ts';

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 502)
      return "Chat couldn't answer right now. Try again in a moment.";
    if (error.status === 0) return error.message;
  }
  return "Couldn't get an answer. Try again.";
}

function search(status: ToolCall['status']) {
  return {
    type: 'tool',
    toolCall: { toolCallId: 'search', name: 'document search', status },
  } as const;
}

// Let the chat stop waiting as soon as the user clicks Stop.
function untilStopped<T>(promise: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', stop));
  });
}

export function createAskResponder(
  getConversationId: () => Promise<number>,
  onConversationReady: (conversationId: number) => void,
): Responder {
  return async function* (question, signal) {
    yield search('started');

    try {
      const conversationId = await untilStopped(getConversationId(), signal);
      onConversationReady(conversationId);
      let searching = true;
      for await (const event of askStream(question, conversationId, signal)) {
        if (event.type === 'error') throw new ApiError(502, event.detail);
        if (searching) {
          yield search('completed');
          searching = false;
        }
        if (event.type === 'delta') {
          yield { type: 'content', delta: event.text };
        } else {
          if (event.answer.citations.length > 0) {
            yield {
              type: 'sources',
              sources: toSources(event.answer.citations),
            };
          }
          yield { type: 'done', model: event.answer.model || undefined };
          return;
        }
      }
      throw new Error('The answer stream ended before completion.');
    } catch (error) {
      // Let useChat handle Stop without showing an error.
      if (signal.aborted) throw error;
      yield search('failed');
      yield {
        type: 'error',
        fault: { message: errorMessage(error), source: 'ask' },
        recoverable: false,
      };
    }
  };
}
