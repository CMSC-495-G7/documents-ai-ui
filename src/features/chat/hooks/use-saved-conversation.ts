import { useEffect, useState } from 'react';
import { getConversation } from '../api/conversations.ts';
import type { SavedConversation } from '../types.ts';

type SavedConversationState =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'loaded'; conversation: SavedConversation }
  | { state: 'failed'; error: unknown };

// The chat session is remounted when its route changes.
export function useSavedConversation(conversationId: number | null) {
  const [saved, setSaved] = useState<SavedConversationState>(() =>
    conversationId === null ? { state: 'none' } : { state: 'loading' },
  );
  const loading = saved.state === 'loading';

  useEffect(() => {
    if (conversationId === null || !loading) return;
    let cancelled = false;
    getConversation(conversationId).then(
      (conversation) => {
        if (!cancelled) setSaved({ state: 'loaded', conversation });
      },
      (error: unknown) => {
        if (!cancelled) setSaved({ state: 'failed', error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [conversationId, loading]);

  function retry() {
    setSaved({ state: 'loading' });
  }

  return { saved, retry };
}
