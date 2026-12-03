import { act, screen, within } from '@testing-library/react';
import * as ReactDOM from 'react-dom/client';
import { expect, it, vi } from 'vitest';

vi.mock('react-dom/client', async (importOriginal) => {
  const original = await importOriginal<typeof import('react-dom/client')>();
  return { ...original, createRoot: vi.fn(original.createRoot) };
});

it('starts the application and shows the sign-in page for a signed-out user', async () => {
  window.history.replaceState(null, '', '/login');
  const container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  const createRoot = vi.mocked(ReactDOM.createRoot);

  try {
    await act(async () => {
      await import('./main.tsx');
    });

    expect(
      await within(container).findByRole('heading', {
        name: 'Sign in to DocumentsAI',
      }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Work email')).toBeInTheDocument();
    expect(createRoot).toHaveBeenCalledWith(container);
  } finally {
    const root = createRoot.mock.results[0]?.value;
    if (root) act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
  }
}, 15000);
