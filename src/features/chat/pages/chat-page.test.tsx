import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { paths } from '../../../common/config/paths.ts';
import {
  askAnswer,
  history,
  makeCitation,
  notFoundAnswer,
  savedAnswer,
} from '../../../testing/chat-fixtures.ts';
import {
  adminUser,
  employeeUser,
  signedInAs,
} from '../../../testing/auth-fixtures.ts';
import {
  fileResponse,
  headersOf,
  jsonResponse,
} from '../../../testing/mock-api.ts';
import { PageShell } from '../../../testing/page-shell.tsx';
import { renderWithRouter } from '../../../testing/render-with-router.tsx';
import type { AskAnswer } from '../types.ts';
import { chatRoutes } from '../chat-routes.tsx';
import { askSettings } from '../../../testing/settings-fixtures.ts';

// jsdom can't draw a PDF
vi.mock('@radixp0int/ai-chat-kit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@radixp0int/ai-chat-kit')>()),
  DocumentPreview: (await import('../../../testing/fake-document-preview.tsx'))
    .FakeDocumentPreview,
}));
// Sets up pdf.js for the real preview, not needed here
vi.mock('../../../common/lib/pdf-worker.ts', () => ({}));

const unavailable = "Chat couldn't answer right now. Try again in a moment.";
const question = 'How much leave do I get?';

// The history list is empty unless a test says otherwise
function renderChat(
  routes: Parameters<typeof signedInAs>[1],
  path: string = paths.chat,
  user = employeeUser,
) {
  const answers: AskAnswer[] = [];
  const askRoute = routes?.['POST /api/ask'];
  const capturedAsk = askRoute
    ? async (init: RequestInit) => {
        const reply =
          typeof askRoute === 'function' ? await askRoute(init) : askRoute;
        if (
          !(reply instanceof Response) &&
          reply.status === 200 &&
          reply.body
        ) {
          const answer = reply.body as AskAnswer;
          answers.push(answer);
          const text = `event: delta\ndata: ${JSON.stringify({ text: answer.answer })}\n\n`;
          const done = `event: done\ndata: ${JSON.stringify(answer)}\n\n`;
          return new Response(text + done, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        return reply instanceof Response ? reply : jsonResponse(reply);
      }
    : undefined;
  const fetchMock = signedInAs(user, {
    'GET /api/ask/conversations': { status: 200, body: [] },
    'POST /api/ask/conversations': {
      status: 200,
      body: { id: 7, created_at: '2026-11-16T15:30:00Z', answers: [] },
    },
    'GET /api/ask/conversations/7': () => ({
      status: 200,
      body: { id: 7, created_at: '2026-11-16T15:30:00Z', answers },
    }),
    'GET /api/ask/conversations/5': {
      status: 200,
      body: {
        id: 5,
        created_at: '2026-11-16T15:00:00Z',
        answers: [savedAnswer],
      },
    },
    ...routes,
    ...(capturedAsk ? { 'POST /api/ask/stream': capturedAsk } : {}),
  });
  const router = renderWithRouter(
    [
      {
        element: <PageShell />,
        children: [{ path: paths.chat, children: chatRoutes }],
      },
    ],
    path,
  );
  return { fetchMock, router };
}

describe('chat settings access', () => {
  it('shows chat settings to admins and hides them from employees', async () => {
    renderChat(
      { 'GET /api/ask/settings': { status: 200, body: askSettings } },
      paths.chat,
      adminUser,
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Chat settings' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(
      await within(dialog).findByRole('radio', { name: 'OpenAI' }),
    ).toBeChecked();
    expect(
      within(dialog).getByLabelText('Document passages'),
    ).toBeInTheDocument();
  });

  it('does not show chat settings to employees', async () => {
    renderChat({});
    await screen.findByRole('textbox', { name: 'Message DocumentsAI' });
    expect(
      screen.queryByRole('button', { name: 'Chat settings' }),
    ).not.toBeInTheDocument();
  });
});

function historyList() {
  return screen.findByRole('list', { name: 'Recent questions' });
}

function askCalls(fetchMock: ReturnType<typeof signedInAs>) {
  return fetchMock.mock.calls.filter(
    ([url]) => String(url) === '/api/ask/stream',
  );
}

function questionBox() {
  return screen.getByRole('textbox', { name: 'Message DocumentsAI' });
}

async function ask(text: string) {
  await userEvent.type(questionBox(), text);
  await userEvent.click(screen.getByRole('button', { name: 'Send message' }));
}

async function waitForResponse() {
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Stop response' }),
    ).not.toBeInTheDocument(),
  );
}

describe('ChatPage', () => {
  it('displays streamed text before completion and attaches citations', async () => {
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        controller = streamController;
      },
    });
    renderChat({
      'POST /api/ask/stream': () =>
        new Response(body, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    });

    await ask(question);
    controller!.enqueue(
      new TextEncoder().encode(
        `event: delta\ndata: ${JSON.stringify({ text: 'Partial answer' })}\n\n`,
      ),
    );
    expect(await screen.findByText('Partial answer')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Open reference 1' }),
    ).toBeNull();

    controller!.enqueue(
      new TextEncoder().encode(
        `event: delta\ndata: ${JSON.stringify({ text: ' [1].' })}\n\n` +
          `event: done\ndata: ${JSON.stringify({ ...askAnswer, answer: 'Partial answer [1].' })}\n\n`,
      ),
    );
    controller!.close();
    await waitForResponse();
    expect(
      await screen.findByRole('button', { name: 'Open reference 1' }),
    ).toBeInTheDocument();
  });

  it('shows an error if the provider fails after a partial answer', async () => {
    const body =
      'event: delta\ndata: {"text":"Partial answer"}\n\n' +
      'event: error\ndata: {"detail":"Unavailable"}\n\n';
    renderChat({ 'POST /api/ask/stream': () => new Response(body) });

    await ask(question);

    expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
  });

  it('starts with a greeting and the question box', () => {
    renderChat({});

    expect(
      screen.getByRole('heading', { level: 1, name: /your documents/ }),
    ).toBeInTheDocument();
    expect(questionBox()).toBeInTheDocument();
  });

  it('shows the answer with links to its sources', async () => {
    const { fetchMock } = renderChat({
      'POST /api/ask': { status: 200, body: askAnswer },
    });

    await ask(question);

    await waitFor(() =>
      expect(screen.getByText(/You get 20 days/)).toBeInTheDocument(),
    );
    expect(screen.getByText(question)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open reference 1' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Open reference 2' }),
    ).toBeInTheDocument();
    await screen.findByRole('button', { name: /Employee Handbook/ });
    fireEvent.click(screen.getByRole('button', { name: 'Open reference 1' }));
    expect(
      await screen.findByLabelText('Reference 1: Employee Handbook'),
    ).toBeInTheDocument();
    const [, init] = askCalls(fetchMock)[0];
    expect(JSON.parse(init?.body as string)).toEqual({
      question,
      conversation_id: 7,
    });
  });

  it('shows that chat is searching while it waits for an answer', async () => {
    let reply: (body: AskAnswer) => void = () => {};
    renderChat({
      'POST /api/ask': () =>
        new Promise((resolve) => {
          reply = (body) => resolve({ status: 200, body });
        }),
    });

    await ask(question);

    expect(
      await screen.findByText('Running document search…'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Stop response' }),
    ).toBeInTheDocument();

    reply(askAnswer);
    await waitFor(() =>
      expect(screen.getByText(/You get 20 days/)).toBeInTheDocument(),
    );
    expect(screen.queryByText('Running document search…')).toBeNull();
  });

  it('shows the excerpt and page when you open a source', async () => {
    renderChat({ 'POST /api/ask': { status: 200, body: askAnswer } });
    await ask(question);

    // Source buttons appear when the completed stream supplies citation data.
    await userEvent.click(
      await screen.findByRole('button', { name: /Employee Handbook/ }),
    );

    const panel = await screen.findByLabelText(
      'Reference 1: Employee Handbook',
    );
    expect(
      within(panel).getByText('Employees get 20 days of paid leave per year.'),
    ).toBeInTheDocument();
    // The pop-out dialog repeats the label, so there are two
    expect(within(panel).getAllByText('Page 3')[0]).toBeInTheDocument();
  });

  it('shows the section for a Word document', async () => {
    renderChat({ 'POST /api/ask': { status: 200, body: askAnswer } });
    await ask(question);

    await userEvent.click(
      await screen.findByRole('button', { name: /Leave Policy/ }),
    );

    const panel = await screen.findByLabelText('Reference 2: Leave Policy');
    expect(within(panel).getAllByText('Carry over')[0]).toBeInTheDocument();
  });

  it('shows "not found" with no citations', async () => {
    renderChat({ 'POST /api/ask': { status: 200, body: notFoundAnswer } });

    await ask('What is the wifi password?');

    await waitFor(() =>
      expect(
        screen.getByText("I couldn't find this in the documents"),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /Open reference/ })).toBeNull();
  });

  it('explains when chat is unavailable and lets you retry', async () => {
    let calls = 0;
    const { fetchMock } = renderChat({
      'POST /api/ask': () => {
        calls += 1;
        return calls === 1
          ? {
              status: 502,
              body: { detail: 'The answer service is unavailable.' },
            }
          : { status: 200, body: askAnswer };
      },
    });

    await ask(question);

    expect(await screen.findByRole('alert')).toHaveTextContent(unavailable);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() =>
      expect(screen.getByText(/You get 20 days/)).toBeInTheDocument(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(askCalls(fetchMock)).toHaveLength(2);
    // Retrying keeps a single copy of the question in the chat.
    expect(screen.getAllByText(question)).toHaveLength(1);
  });

  it("says so when the server can't be reached", async () => {
    // No route, so fetch fails like when the API is down
    renderChat({});

    await ask(question);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the server.',
    );
  });

  it('shows a general error for anything else', async () => {
    renderChat({ 'POST /api/ask': { status: 500, body: { detail: 'Boom' } } });

    await ask(question);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't get an answer. Try again.",
    );
  });

  it("doesn't send a blank question", async () => {
    const { fetchMock } = renderChat({});

    await userEvent.type(questionBox(), '   ');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    await userEvent.type(questionBox(), '{Enter}');

    expect(askCalls(fetchMock)).toHaveLength(0);
    expect(
      screen.getByRole('heading', { level: 1, name: /your documents/ }),
    ).toBeInTheDocument();
  });
});

describe('ChatPage history', () => {
  it('reopens all saved turns and sends a follow-up to the same conversation', async () => {
    const { fetchMock } = renderChat(
      {
        'GET /api/ask/conversations/5': {
          status: 200,
          body: {
            id: 5,
            created_at: '2026-11-16T15:00:00Z',
            answers: [savedAnswer, notFoundAnswer],
          },
        },
        'POST /api/ask': { status: 200, body: askAnswer },
      },
      '/chat?conversation=5',
    );

    expect(
      await screen.findByText(/up to two days a week/),
    ).toBeInTheDocument();
    expect(screen.getByText(notFoundAnswer.answer)).toBeInTheDocument();

    await ask(question);

    await waitFor(() =>
      expect(screen.getByText(/You get 20 days/)).toBeInTheDocument(),
    );
    const [, init] = askCalls(fetchMock)[0];
    expect(JSON.parse(init?.body as string)).toEqual({
      question,
      conversation_id: 5,
    });
    expect(
      fetchMock.mock.calls.filter(
        ([url, options]) =>
          String(url) === '/api/ask/conversations' &&
          options?.method === 'POST',
      ),
    ).toHaveLength(0);
  });

  it('keeps a new conversation open for a second question', async () => {
    const { fetchMock, router } = renderChat({
      'POST /api/ask': { status: 200, body: askAnswer },
    });

    await ask(question);
    await waitFor(() =>
      expect(
        router.state.location.pathname + router.state.location.search,
      ).toBe('/chat?conversation=7'),
    );
    await ask('Who qualifies?');
    await waitFor(() => expect(askCalls(fetchMock)).toHaveLength(2));

    const [, init] = askCalls(fetchMock)[1];
    expect(JSON.parse(init?.body as string)).toEqual({
      question: 'Who qualifies?',
      conversation_id: 7,
    });
  });

  it('lists your recent questions, newest first', async () => {
    renderChat({
      'GET /api/ask/conversations': { status: 200, body: history },
    });

    const rows = within(await historyList()).getAllByRole('link');
    expect(rows[0]).toHaveTextContent('Can I work from home?');
    expect(rows[1]).toHaveTextContent('When is payday?');
  });

  it('says when there are no questions yet', async () => {
    renderChat({});

    expect(
      await screen.findByText('Questions you ask show up here.'),
    ).toBeInTheDocument();
  });

  it('shows an error with Retry when the list fails', async () => {
    let calls = 0;
    renderChat({
      'GET /api/ask/conversations': () => {
        calls += 1;
        return calls === 1
          ? { status: 500, body: { detail: 'Boom' } }
          : { status: 200, body: history };
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load your questions.",
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await historyList()).toHaveTextContent('Can I work from home?');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the saved answer when you pick a question', async () => {
    const { router } = renderChat({
      'GET /api/ask/conversations': { status: 200, body: history },
      'GET /api/ask/5': { status: 200, body: savedAnswer },
    });

    await userEvent.click(
      within(await historyList()).getByRole('link', {
        name: /Can I work from home/,
      }),
    );

    expect(
      await screen.findByText(/up to two days a week/),
    ).toBeInTheDocument();
    expect(router.state.location.pathname + router.state.location.search).toBe(
      '/chat?conversation=5',
    );
    // The question bubble, plus the row in the list
    expect(screen.getAllByText('Can I work from home?')).toHaveLength(2);
    expect(
      within(await historyList()).getByRole('link', {
        name: /Can I work from home/,
      }),
    ).toHaveAttribute('aria-current', 'page');

    await userEvent.click(
      screen.getByRole('button', { name: 'Open reference 1' }),
    );
    expect(
      screen.getByLabelText('Reference 1: Remote Work Policy'),
    ).toBeInTheDocument();
  });

  it('opens a saved answer from its address, so a reload keeps it', async () => {
    renderChat(
      { 'GET /api/ask/5': { status: 200, body: savedAnswer } },
      '/chat/5',
    );

    expect(screen.getByText('Loading this answer…')).toBeInTheDocument();
    expect(
      await screen.findByText(/up to two days a week/),
    ).toBeInTheDocument();
    expect(screen.getByText('Can I work from home?')).toBeInTheDocument();
  });

  it("says when the answer isn't in your history", async () => {
    renderChat(
      {
        'GET /api/ask/99': {
          status: 404,
          body: { detail: 'Answer not found.' },
        },
      },
      '/chat/99',
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This answer isn't in your history.",
    );
  });

  it("says when the conversation isn't in your history", async () => {
    renderChat(
      {
        'GET /api/ask/conversations/99': {
          status: 404,
          body: { detail: 'Conversation not found.' },
        },
      },
      '/chat?conversation=99',
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This conversation isn't in your history.",
    );
  });

  it('keeps asking after a saved answer', async () => {
    renderChat(
      {
        'GET /api/ask/5': { status: 200, body: savedAnswer },
        'POST /api/ask': { status: 200, body: askAnswer },
      },
      '/chat/5',
    );
    await screen.findByText(/up to two days a week/);

    await ask(question);

    expect(await screen.findByText(/You get 20 days/)).toBeInTheDocument();
    expect(screen.getByText(/up to two days a week/)).toBeInTheDocument();
  });

  it('shows a new answer in the list without a reload', async () => {
    let asked = false;
    renderChat({
      'GET /api/ask/conversations': () => ({
        status: 200,
        body: asked
          ? [
              { id: 7, question, created_at: '2026-11-16T15:30:00Z' },
              ...history,
            ]
          : history,
      }),
      'POST /api/ask': () => {
        asked = true;
        return { status: 200, body: askAnswer };
      },
    });
    await historyList();

    await ask(question);

    await screen.findByText(/You get 20 days/);
    const newest = await within(await historyList()).findByRole('link', {
      // Plain text, not a RegExp: the "?" in the question is a regex symbol
      name: (name) => name.includes(question),
    });
    expect(newest).toHaveAttribute('href', '/chat?conversation=7');
  });

  it('New chat clears a conversation on /chat too', async () => {
    const { router } = renderChat({
      'POST /api/ask': { status: 200, body: askAnswer },
    });
    await ask(question);
    await screen.findByText(/You get 20 days/);

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));

    expect(router.state.location.pathname).toBe('/chat');
    expect(
      await screen.findByRole('heading', { level: 1, name: /your documents/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/You get 20 days/)).toBeNull();
  });

  it('New chat leaves a saved answer for an empty chat', async () => {
    const { router } = renderChat(
      { 'GET /api/ask/5': { status: 200, body: savedAnswer } },
      '/chat/5',
    );
    await screen.findByText(/up to two days a week/);

    await userEvent.click(screen.getByRole('button', { name: 'New chat' }));

    expect(router.state.location.pathname).toBe('/chat');
    expect(
      await screen.findByRole('heading', { level: 1, name: /your documents/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/up to two days a week/)).toBeNull();
  });
});

describe('ChatPage original file', () => {
  async function openOriginal() {
    await userEvent.click(
      await screen.findByRole('button', { name: /Employee Handbook/ }),
    );
    const panel = await screen.findByLabelText(
      'Reference 1: Employee Handbook',
    );
    await userEvent.click(within(panel).getByRole('tab', { name: 'Original' }));
  }

  it('fetches the cited file with your token and shows it', async () => {
    const { fetchMock } = renderChat({
      'POST /api/ask': { status: 200, body: askAnswer },
      'GET /api/documents/1/file': () =>
        fileResponse('%PDF-1.7', 'application/pdf'),
    });
    await ask(question);

    await openOriginal();

    expect(
      await screen.findByRole('group', {
        name: 'Original document: Employee Handbook',
      }),
    ).toHaveTextContent('pdf preview of application/pdf');
    const call = fetchMock.mock.calls.findIndex(
      ([url]) => String(url) === '/api/documents/1/file',
    );
    expect(headersOf(fetchMock, call).Authorization).toBe(
      'Bearer access-token',
    );
  });

  it('shows only the excerpt for a deleted document', async () => {
    renderChat({
      'POST /api/ask': {
        status: 200,
        body: {
          ...askAnswer,
          answer: 'You get 20 days of paid leave [1].',
          citations: [makeCitation({ chunk_id: null, document_id: null })],
        },
      },
    });
    await ask(question);

    await userEvent.click(
      await screen.findByRole('button', { name: /Employee Handbook/ }),
    );

    const panel = await screen.findByLabelText(
      'Reference 1: Employee Handbook',
    );
    expect(
      within(panel).getByText('Employees get 20 days of paid leave per year.'),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('tab', { name: 'Original' })).toBeNull();
  });

  it("explains when the file can't be found", async () => {
    renderChat({
      'POST /api/ask': { status: 200, body: askAnswer },
      'GET /api/documents/1/file': {
        status: 404,
        body: { detail: 'Document not found.' },
      },
    });
    await ask(question);

    await openOriginal();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This document isn't available anymore.",
    );
  });
});
