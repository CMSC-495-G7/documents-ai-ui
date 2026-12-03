import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '../../../testing/mock-api.ts';
import { askQuestion } from './ask-question.ts';
import {
  createConversation,
  getConversation,
  listConversations,
} from './conversations.ts';

afterEach(() => vi.unstubAllGlobals());

describe('conversation API', () => {
  const conversation = {
    id: 12,
    created_at: '2026-11-30T12:00:00Z',
    answers: [],
  };

  it('creates a conversation', async () => {
    const fetch = mockApi({
      'POST /api/ask/conversations': { status: 200, body: conversation },
    });

    await expect(createConversation()).resolves.toEqual(conversation);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('loads a saved conversation', async () => {
    mockApi({
      'GET /api/ask/conversations/12': { status: 200, body: conversation },
    });

    await expect(getConversation(12)).resolves.toEqual(conversation);
  });

  it('lists conversations, including ones without a first question', async () => {
    const history = [
      { id: 12, created_at: conversation.created_at, question: null },
      {
        id: 11,
        created_at: conversation.created_at,
        question: 'First question',
      },
    ];
    mockApi({ 'GET /api/ask/conversations': { status: 200, body: history } });

    await expect(listConversations()).resolves.toEqual(history);
  });

  it('includes the conversation ID when asking within a conversation', async () => {
    const fetch = mockApi({ 'POST /api/ask': { status: 200, body: {} } });

    await askQuestion('Question', 12);

    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({
      question: 'Question',
      conversation_id: 12,
    });
  });

  it('keeps the existing request shape without a conversation ID', async () => {
    const fetch = mockApi({ 'POST /api/ask': { status: 200, body: {} } });

    await askQuestion('Question');

    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({
      question: 'Question',
    });
  });
});
