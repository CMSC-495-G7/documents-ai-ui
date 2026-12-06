import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { adminUser, signedInAs } from '../../../testing/auth-fixtures.ts';
import {
  askSettings,
  withProvider,
} from '../../../testing/settings-fixtures.ts';
import { SettingsDialog } from './settings-dialog.tsx';

describe('SettingsDialog', () => {
  it('resets the passage count to the server default with the keyboard', async () => {
    const fetchMock = signedInAs(adminUser, {
      'GET /api/ask/settings': {
        status: 200,
        body: { ...askSettings, max_context_chunks: 6 },
      },
      'PATCH /api/ask/settings': { status: 200, body: askSettings },
    });
    render(<SettingsDialog open onClose={() => {}} />);
    const select = await screen.findByRole('combobox', {
      name: 'Document passages',
    });
    select.focus();
    await userEvent.keyboard('{Enter}{Home}{Enter}');
    await userEvent.click(
      screen.getByRole('button', { name: 'Save passages' }),
    );
    expect(
      await screen.findByText('Passage setting saved.'),
    ).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
      max_context_chunks: null,
    });
  });
  it('saves answer length', async () => {
    const fetchMock = signedInAs(adminUser, {
      'GET /api/ask/settings': { status: 200, body: askSettings },
      'PATCH /api/ask/settings': {
        status: 200,
        body: {
          ...askSettings,
          answer_length: 'concise',
        },
      },
    });
    render(<SettingsDialog open onClose={() => {}} />);
    await userEvent.click(await screen.findByLabelText('Answer length'));
    await userEvent.click(
      await screen.findByRole('option', { name: 'Concise' }),
    );
    expect(screen.queryByLabelText('Answer format')).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Save answer preferences' }),
    );
    expect(
      await screen.findByText('Answer preferences saved.'),
    ).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
      answer_length: 'concise',
    });
  });
  it('saves a workspace passage count alongside model settings', async () => {
    const fetchMock = signedInAs(adminUser, {
      'GET /api/ask/settings': { status: 200, body: askSettings },
      'PATCH /api/ask/settings': {
        status: 200,
        body: { ...askSettings, max_context_chunks: 6 },
      },
    });
    render(<SettingsDialog open onClose={() => {}} />);
    await userEvent.click(await screen.findByLabelText('Document passages'));
    await userEvent.click(await screen.findByRole('option', { name: '6' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Save passages' }),
    );
    expect(
      await screen.findByText('Passage setting saved.'),
    ).toBeInTheDocument();
    const patch = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({
      max_context_chunks: 6,
    });
  });
  it('loads settings when opened and reloads them after closing and reopening', async () => {
    let requests = 0;
    const fetchMock = signedInAs(adminUser, {
      'GET /api/ask/settings': () => ({
        status: 200,
        body: ++requests === 1 ? askSettings : withProvider('gemini'),
      }),
    });
    const onClose = vi.fn();
    const { rerender } = render(
      <SettingsDialog open={false} onClose={onClose} />,
    );

    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    rerender(<SettingsDialog open onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toHaveAccessibleDescription(
      'These apply to everyone in your workspace.',
    );
    expect(
      await within(dialog).findByRole('radio', { name: 'OpenAI' }),
    ).toBeChecked();
    await userEvent.click(
      within(dialog).getByRole('radio', { name: 'Gemini' }),
    );
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled();

    rerender(<SettingsDialog open={false} onClose={onClose} />);
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();

    rerender(<SettingsDialog open onClose={onClose} />);
    expect(await screen.findByRole('radio', { name: 'Gemini' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks the parent to close when the close button is clicked', async () => {
    signedInAs(adminUser, {
      'GET /api/ask/settings': { status: 200, body: askSettings },
    });
    const onClose = vi.fn();
    render(<SettingsDialog open onClose={onClose} />);

    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('asks the parent to close when the dialog receives a cancel event', () => {
    signedInAs(adminUser, {
      'GET /api/ask/settings': { status: 200, body: askSettings },
    });
    const onClose = vi.fn();
    render(<SettingsDialog open onClose={onClose} />);

    fireEvent(
      screen.getByRole('dialog', { name: 'Settings' }),
      new Event('cancel', { bubbles: false, cancelable: true }),
    );

    expect(onClose).toHaveBeenCalledOnce();
  });
});
