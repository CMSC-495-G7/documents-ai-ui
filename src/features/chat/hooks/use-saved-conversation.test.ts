import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getConversation } from '../api/conversations.ts';
import { useSavedConversation } from './use-saved-conversation.ts';

vi.mock('../api/conversations.ts', () => ({ getConversation: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

describe('useSavedConversation', () => {
  it('does not load anything for a new chat', () => {
    const { result } = renderHook(() => useSavedConversation(null));

    expect(result.current.saved).toEqual({ state: 'none' });
    expect(getConversation).not.toHaveBeenCalled();
  });

  it('loads a conversation', async () => {
    const conversation = {
      id: 12,
      created_at: '2026-11-30T12:00:00Z',
      answers: [],
    };
    vi.mocked(getConversation).mockResolvedValue(conversation);
    const { result } = renderHook(() => useSavedConversation(12));

    await waitFor(() =>
      expect(result.current.saved).toEqual({ state: 'loaded', conversation }),
    );
    expect(getConversation).toHaveBeenCalledWith(12);
  });

  it('allows retry after a failed request', async () => {
    const error = new Error('Unavailable');
    const conversation = {
      id: 12,
      created_at: '2026-11-30T12:00:00Z',
      answers: [],
    };
    vi.mocked(getConversation)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(conversation);
    const { result } = renderHook(() => useSavedConversation(12));

    await waitFor(() =>
      expect(result.current.saved).toEqual({ state: 'failed', error }),
    );
    act(() => result.current.retry());
    await waitFor(() =>
      expect(result.current.saved).toEqual({ state: 'loaded', conversation }),
    );
  });
});
