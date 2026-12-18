import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import ComparisonTeamSelect, { type ComparisonTeamOption } from '@/components/dashboard/ComparisonTeamSelect';

const teams: ComparisonTeamOption[] = [
  { teamId: 'alpha', teamName: 'Alpha', overallHealth: 2.5 },
  { teamId: 'beta', teamName: 'Beta', overallHealth: 1 },
  { teamId: 'delta', teamName: 'Delta', overallHealth: 2 },
  { teamId: 'coorg', teamName: 'Coorg', overallHealth: 3, disabled: true },
];

function Harness({ initial = [] as string[] }) {
  const [selected, setSelected] = useState(initial);
  return (
    <div>
      <button type="button">Outside</button>
      <ComparisonTeamSelect teams={teams} selectedIds={selected} onChange={setSelected} />
      <div data-testid="selection">{selected.join(',')}</div>
    </div>
  );
}

function selection() {
  return screen.getByTestId('selection').textContent;
}

async function openList(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('combobox', { name: 'Search teams' }));
  return screen.findByTestId('comparison-team-listbox');
}

async function tabTo(user: ReturnType<typeof userEvent.setup>, label: string) {
  const target = screen.getByLabelText(label);
  const seen: string[] = [];
  for (let step = 0; step < 12; step += 1) {
    if (document.activeElement === target) return target;
    const active = document.activeElement;
    seen.push(active instanceof HTMLElement
      ? active.getAttribute('aria-label') || active.getAttribute('data-testid') || active.tagName
      : 'none');
    await user.tab();
  }
  throw new Error(`Tab did not reach ${label}. Focus visited: ${seen.join(' -> ')}`);
}

describe('comparison team selector', () => {
  it('opens from the search field, closes from the chevron, and keeps the selection count', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const search = screen.getByRole('combobox', { name: 'Search teams' });
    expect(search).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('0 selected');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();

    await user.click(search);
    expect(search).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox', { name: 'Select teams to compare' });
    expect(list).toHaveAttribute('aria-multiselectable', 'true');
    expect(within(list).getAllByRole('option')).toHaveLength(4);
    expect(screen.queryByRole('combobox', { name: 'Search teams' })).toBe(search);

    await user.click(screen.getByRole('button', { name: 'Close team list' }));
    expect(search).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('0 selected');
  });

  it('toggles one team on click, Cmd-click, and Ctrl-click without clearing the others', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-option-alpha'));
    expect(selection()).toBe('alpha');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('1 selected');
    expect(screen.getByRole('option', { name: /Alpha/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByLabelText('Remove Alpha')).toBeInTheDocument();

    await user.keyboard('{Meta>}');
    await user.click(screen.getByTestId('comparison-option-beta'));
    await user.keyboard('{/Meta}');
    expect(selection()).toBe('alpha,beta');

    await user.keyboard('{Control>}');
    await user.click(screen.getByTestId('comparison-option-alpha'));
    await user.keyboard('{/Control}');
    expect(selection()).toBe('beta');
    expect(screen.queryByLabelText('Remove Alpha')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Remove Beta')).toBeInTheDocument();
  });

  it('adds only matching eligible teams from the focused list and keeps selections outside the search', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['alpha']} />);
    await openList(user);
    const search = screen.getByTestId('comparison-team-search');
    await user.type(search, 'eta');
    expect(screen.getByTestId('comparison-select-all')).toHaveTextContent('Select all matching');
    expect(screen.getByTestId('comparison-option-beta')).toBeInTheDocument();
    expect(screen.queryByTestId('comparison-option-alpha')).not.toBeInTheDocument();
    expect(screen.queryByTestId('comparison-option-delta')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Remove Alpha')).toBeInTheDocument();

    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('comparison-option-beta')).toHaveFocus();
    await user.keyboard('{Control>}a{/Control}');
    expect(selection()).toBe('alpha,beta');
    expect(selection()).not.toContain('delta');
    expect(selection()).not.toContain('coorg');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('2 selected');

    await user.click(screen.getByTestId('comparison-select-all'));
    expect(selection()).toBe('alpha,beta');
  });

  it('selects every eligible team with Cmd+A when the search is empty and leaves a disabled team out', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    expect(screen.getByTestId('comparison-select-all')).toHaveTextContent('Select all');
    await user.click(screen.getByTestId('comparison-team-search'));
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Meta>}a{/Meta}');
    expect(selection()).toBe('alpha,beta,delta');
    expect(screen.getByTestId('comparison-option-coorg')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('comparison-option-coorg')).toHaveAttribute('aria-selected', 'false');
  });

  it('keeps text selection in the search field and ignores select-all outside the list', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    const search = screen.getByRole('combobox', { name: 'Search teams' });
    await user.type(search, 'Al');
    await user.keyboard('{Control>}a{/Control}');
    expect(search).toHaveValue('Al');
    expect(selection()).toBe('');

    await user.click(screen.getByRole('button', { name: 'Outside' }));
    await user.keyboard('{Control>}a{/Control}');
    await user.keyboard('{Meta>}a{/Meta}');
    expect(selection()).toBe('');
    expect(search).toHaveValue('');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Outside' })).toHaveFocus();

    await user.click(search);
    await user.type(search, 'eta');
    expect(screen.getByTestId('comparison-option-beta')).toBeInTheDocument();
    expect(screen.queryByTestId('comparison-option-alpha')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('comparison-option-beta'));
    expect(search).toHaveValue('eta');
    expect(selection()).toBe('beta');
    await user.click(screen.getByRole('button', { name: 'Outside' }));
    expect(search).toHaveValue('');
    expect(selection()).toBe('beta');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('1 selected');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    await user.click(search);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(screen.getByRole('option', { name: /Beta/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('filters without dropping selections, then clears all or one chip', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-option-alpha'));
    await user.click(screen.getByTestId('comparison-option-beta'));
    await user.type(screen.getByTestId('comparison-team-search'), 'zzz');
    expect(screen.getByTestId('comparison-no-match')).toHaveTextContent('No teams match your search');
    expect(selection()).toBe('alpha,beta');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('2 selected');
    expect(screen.getByLabelText('Remove Alpha')).toBeInTheDocument();

    await user.clear(screen.getByTestId('comparison-team-search'));
    await user.click(screen.getByTestId('comparison-clear'));
    expect(selection()).toBe('');
    expect(screen.queryByTestId('comparison-selected-chips')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('comparison-option-alpha'));
    await user.click(screen.getByTestId('comparison-option-beta'));
    await user.click(screen.getByLabelText('Remove Alpha'));
    expect(selection()).toBe('beta');
    expect(screen.getByLabelText('Remove Beta')).not.toHaveFocus();
  });

  it('moves focus to the next chip when Remove is activated with the keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-option-alpha'));
    await user.click(screen.getByTestId('comparison-option-beta'));

    const removeAlpha = await tabTo(user, 'Remove Alpha');
    expect(removeAlpha).toHaveFocus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByLabelText('Remove Beta')).toHaveFocus());
    expect(screen.queryByLabelText('Remove Alpha')).not.toBeInTheDocument();
    expect(selection()).toBe('beta');
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('1 selected');
  });

  it('returns focus to the search field when the last chip is removed with the keyboard', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-option-alpha'));

    const removeAlpha = await tabTo(user, 'Remove Alpha');
    expect(removeAlpha).toHaveFocus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search teams' })).toHaveFocus());
    expect(selection()).toBe('');
    expect(screen.queryByTestId('comparison-selected-chips')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove Alpha')).not.toBeInTheDocument();
  });

  it('moves through options with the keyboard, toggles with Space, and Escape returns to the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-team-search'));
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('comparison-option-alpha')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByTestId('comparison-option-beta')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByTestId('comparison-option-alpha')).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByTestId('comparison-option-coorg')).toHaveFocus();
    await user.keyboard('{Home}');
    await user.keyboard(' ');
    expect(selection()).toBe('alpha');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');
    expect(selection()).toBe('alpha,beta');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Search teams' })).toHaveFocus();
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    expect(selection()).toBe('alpha,beta');
  });

  it('reopens the list when typing after Escape and keeps the existing selection', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['alpha']} />);
    const search = screen.getByRole('combobox', { name: 'Search teams' });
    await user.click(search);
    expect(await screen.findByTestId('comparison-team-listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('comparison-team-listbox')).not.toBeInTheDocument();
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('eta');
    expect(search).toHaveValue('eta');
    expect(search).toHaveAttribute('aria-expanded', 'true');
    const list = await screen.findByTestId('comparison-team-listbox');
    expect(within(list).getByTestId('comparison-option-beta')).toBeInTheDocument();
    expect(within(list).queryByTestId('comparison-option-alpha')).not.toBeInTheDocument();
    expect(within(list).queryByTestId('comparison-option-delta')).not.toBeInTheDocument();
    expect(selection()).toBe('alpha');
    expect(screen.getByLabelText('Remove Alpha')).toBeInTheDocument();
    expect(screen.getByTestId('comparison-selected-count')).toHaveTextContent('1 selected');
  });

  it('does not select a disabled team from a click or from Select all', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await openList(user);
    await user.click(screen.getByTestId('comparison-option-coorg'));
    expect(selection()).toBe('');
    await user.click(screen.getByTestId('comparison-select-all'));
    expect(selection()).toBe('alpha,beta,delta');
  });

  it('does not add a hidden team, a disabled match, or anything when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['alpha']} />);
    await openList(user);
    const search = screen.getByTestId('comparison-team-search');
    await user.type(search, 'zzz');
    expect(screen.getByTestId('comparison-select-all')).toHaveTextContent('Select all matching');
    screen.getByTestId('comparison-team-listbox').focus();
    await user.keyboard('{Control>}a{/Control}');
    await user.click(screen.getByTestId('comparison-select-all'));
    expect(selection()).toBe('alpha');

    await user.clear(search);
    await user.type(search, 'oor');
    expect(screen.getByTestId('comparison-option-coorg')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByTestId('comparison-option-delta')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('comparison-select-all'));
    expect(selection()).toBe('alpha');
    expect(selection()).not.toContain('coorg');
  });
});
