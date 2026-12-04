import type { RouteObject } from 'react-router-dom';
import { ChatPage } from './pages/chat-page.tsx';

// Keep the chat page mounted as its conversation URL changes.
export const chatRoutes: RouteObject[] = [
  {
    element: <ChatPage />,
    children: [
      { index: true, element: <></> },
      { path: ':answerId', element: <></> },
      { path: 'conversations/:conversationId', element: <></> },
    ],
  },
];
