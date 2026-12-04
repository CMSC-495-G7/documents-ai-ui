import { apiRequest } from '../../../common/api/http-client.ts';
import type { ConversationHistoryItem, SavedConversation } from '../types.ts';

export function createConversation() {
  return apiRequest<SavedConversation>('/api/ask/conversations', {
    method: 'POST',
  });
}

export function getConversation(conversationId: number) {
  return apiRequest<SavedConversation>(
    `/api/ask/conversations/${conversationId}`,
  );
}

export function listConversations() {
  return apiRequest<ConversationHistoryItem[]>('/api/ask/conversations');
}
