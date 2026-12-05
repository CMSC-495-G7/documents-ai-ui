# documents-ai-ui

Frontend for Documents AI, built with React 19, React Router, Vite and Vitest.

## Setup

Use Node.js 22.22.2 or newer in the 22.x series, 24.15.0 or newer in the 24.x
series, or 26.0.0 and newer. These versions match the current test dependencies.
Check your version with `node --version`.

```bash
npm install
npm run dev
```

To try Chat locally, start the Documents AI API on port 8000. If it runs on a
different port, set `API_PROXY_TARGET` to the API's base URL before starting Vite.
Sign in and open **Chat**. Ask about a document that has finished processing, then
select a numbered source in the answer to read the excerpt. The answer streams
into the chat as it is generated. Ask a follow-up in the same conversation to
provide context from earlier turns, or start a new chat for a separate topic.
Select a conversation in the history sidebar to reopen its saved messages and
citations.

The API's interactive Swagger UI is available at
`http://127.0.0.1:8000/api/docs`, and its generated OpenAPI schema is at
`http://127.0.0.1:8000/api/openapi.json`. See the API README for local setup,
authentication, and exporting the schema.

### Administrator chat settings

Admins can open **Chat settings** using the gear icon in the chat header. These
settings apply to the entire workspace:

- **Answers:** choose an available OpenAI or Gemini answer provider and select
  **Save**. The server must be configured for the chosen provider.
- **Document passages:** choose 1–10 passages or **Server default**, then
  select **Save passages**. More passages can provide more context but do not
  guarantee a correct answer.
- **Answer length:** choose **Default**, **Concise**, or **Detailed**, then
  select **Save answer preferences**.

Employees cannot change these settings. The server continues to use OpenAI
for embeddings when using real providers, including when Gemini writes answers.

The UI sends questions through `POST /api/ask/stream` and uses conversation
endpoints to create and reopen chats. The original standalone `POST /api/ask`
flow is planned for deprecation but remains supported; there is no removal date
specified. The non-streaming endpoint can also accept a conversation ID.

The current UI requires the conversation and streaming endpoints in the current
API code. Start or rebuild the API so its migrations have run before testing this
feature. The API's default fake provider is useful for testing the flow without
keys, but it repeats the question instead of generating a natural answer. Use a
configured real provider when checking answer quality.

### Check a conversation

1. Sign in as an admin and upload `samples/Remote-Work-POLICY.pdf` from the API
   repository. Wait for the document to show **Ready**.
2. In Chat, ask: "How many days per week can employees work remotely?" Check
   that the answer streams and that a numbered citation opens its source.
3. Ask a follow-up in the same chat: "Who gives final approval for that
   arrangement?" Check the answer and its citation against the document.
4. Reload the page and reopen the conversation from the history sidebar. Check
   that both turns and their citations are still available.
5. Sign in as an employee and repeat the chat check. Confirm that admin-only
   upload and settings actions remain restricted.

Steps 2 and 3 check answer quality with a real provider; with the fake provider,
check the streaming, history, and citation flow instead.

## Scripts

| Command                | What it does                            |
| ---------------------- | --------------------------------------- |
| `npm run dev`          | Start the Vite dev server               |
| `npm run build`        | Type-check and build for production     |
| `npm run preview`      | Serve the production build locally      |
| `npm test`             | Run the Vitest suite once               |
| `npm run test:watch`   | Run Vitest in watch mode                |
| `npm run lint`         | Lint with oxlint                        |
| `npm run typecheck`    | Type-check without building             |
| `npm run format`       | Format everything with Prettier         |
| `npm run format:check` | Check formatting without changing files |

## Test coverage

After installing dependencies, run the UI tests with coverage enabled:

```sh
npm test -- --coverage
```

Vitest prints statement, branch, function, and line coverage in the terminal. It
also writes an HTML report to `coverage/index.html` and a JSON report to
`coverage/coverage-final.json`. Open the HTML report in a browser to inspect
individual files and uncovered lines.

The report includes TypeScript and TSX files under `src`, excluding test files
and the `src/testing` helpers. Generated reports are ignored by Git; save or
share a copy separately when you need coverage evidence.

## Code quality

A husky pre-commit hook runs lint-staged on the files you're committing:

- `.js/.jsx/.ts/.tsx`: `oxlint --fix`, then `prettier --write`
- `.json/.css/.md/.html`: `prettier --write`

If oxlint finds an error, the commit is stopped so you can fix it. Warnings are
shown but don't block the commit.

The oxlint rules in `.oxlintrc.json` aim to catch real bugs rather than enforce
style: hooks misuse, missing `key` props, `==` instead of `===`, `var`,
leftover `debugger` statements (errors), plus unused variables and
`console.log` calls (warnings). Prettier handles all formatting.

## Layout

See [ARCHITECTURE.md](ARCHITECTURE.md) for where code lives and which folders
may import which.

- `src/app/router.tsx`: the main router; mounts each feature's sub-router
- `src/app/layouts/`: the app shell (header and nav)
- `src/features/<feature>/<feature>-routes.tsx`: each feature's sub-router
- `src/features/`: `auth` (`/login`), `chat` (`/chat`), `ingestion` (`/ingestion`)
- `src/common/config/paths.ts`: the base path of every feature
- `src/testing/`: Vitest setup and the `renderWithRouter` helper
- `designs/`: HTML design mockups (excluded from linting and formatting)

Tests render routes with `renderWithRouter`. See `src/app/router.test.tsx`.
