import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SelectContextPage from '../page';
import type { AuthContext } from '@/lib/contexts';

const mockRouter = { replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => mockRouter }));
vi.mock('@/lib/auth', () => ({ logout: vi.fn() }));

const fetchContexts = vi.fn();
const selectContext = vi.fn();
vi.mock('@/lib/contexts', async () => {
  const actual = await vi.importActual<typeof import('@/lib/contexts')>('@/lib/contexts');
  return {
    ...actual,
    fetchContexts: () => fetchContexts(),
    selectContext: (c: AuthContext) => selectContext(c),
  };
});

const pod = (id: string, role: 'lead' | 'member', name = `Pod ${id}`): AuthContext => ({
  type: 'team', teamId: id, teamName: name, role, levelId: role === 'lead' ? 'level-4' : 'level-5',
});
const org: AuthContext = { type: 'org', role: 'org', levelId: 'level-3' };
const leads = [pod('l1', 'lead'), pod('l2', 'lead')];
const members = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => pod(id, 'member'));

const options = (select: HTMLElement) =>
  within(select).getAllByRole('option').map((o) => (o as HTMLOptionElement).value);
const continueButton = () => screen.getByRole('button', { name: /continue/i });

beforeEach(() => {
  vi.clearAllMocks();
  selectContext.mockImplementation(async (c: AuthContext) => c);
});

describe('SelectContextPage pod dropdowns', () => {
  it('lists 2 lead pods and 5 member pods in their own dropdowns', async () => {
    fetchContexts.mockResolvedValue([...members, ...leads]);
    render(<SelectContextPage />);
    const lead = await screen.findByLabelText('Team Lead pod');
    const member = screen.getByLabelText('User pod');
    expect(options(lead)).toEqual(['', 'l1', 'l2']);
    expect(options(member)).toEqual(['', 'm1', 'm2', 'm3', 'm4', 'm5']);
    expect(within(lead).getByRole('option', { name: 'Select a pod' })).toBeInTheDocument();
  });

  it('keeps Continue disabled until a pod is chosen, then opens that role and pod', async () => {
    fetchContexts.mockResolvedValue([...members, ...leads]);
    const user = userEvent.setup();
    render(<SelectContextPage />);
    const lead = await screen.findByLabelText('Team Lead pod');
    expect(continueButton()).toBeDisabled();
    await user.selectOptions(lead, 'l2');
    expect(continueButton()).toBeEnabled();
    await user.click(continueButton());
    await waitFor(() => expect(selectContext).toHaveBeenCalledWith(leads[1]));
    expect(mockRouter.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('clears the pod when the role changes and blocks stale submission', async () => {
    fetchContexts.mockResolvedValue([...members, ...leads]);
    const user = userEvent.setup();
    render(<SelectContextPage />);
    const lead = await screen.findByLabelText('Team Lead pod');
    await user.selectOptions(lead, 'l1');
    await user.click(screen.getByRole('radio', { name: /^User/ }));
    expect(screen.getByLabelText('User pod')).toHaveValue('');
    expect(continueButton()).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: /^Team Lead/ }));
    expect(screen.getByLabelText('Team Lead pod')).toHaveValue('');
    expect(continueButton()).toBeDisabled();
  });

  it('submits the member context for a pod picked under User', async () => {
    fetchContexts.mockResolvedValue([...members, ...leads]);
    const user = userEvent.setup();
    render(<SelectContextPage />);
    await screen.findByLabelText('User pod');
    await user.click(screen.getByRole('radio', { name: /^User/ }));
    await user.selectOptions(screen.getByLabelText('User pod'), 'm3');
    await user.click(continueButton());
    await waitFor(() => expect(selectContext).toHaveBeenCalledWith(members[2]));
    expect(mockRouter.replace).toHaveBeenCalledWith('/home');
  });

  it('shows an overlapping pod under both roles and submits the chosen role', async () => {
    fetchContexts.mockResolvedValue([pod('x', 'lead', 'Shared'), pod('x', 'member', 'Shared')]);
    const user = userEvent.setup();
    render(<SelectContextPage />);
    await screen.findByLabelText('Team Lead pod');
    expect(options(screen.getByLabelText('Team Lead pod'))).toEqual(['', 'x']);
    expect(options(screen.getByLabelText('User pod'))).toEqual(['', 'x']);
    await user.click(screen.getByRole('radio', { name: /^User/ }));
    await user.selectOptions(screen.getByLabelText('User pod'), 'x');
    await user.click(continueButton());
    await waitFor(() => expect(selectContext).toHaveBeenCalledWith(expect.objectContaining({ teamId: 'x', role: 'member' })));
  });

  it('shows the workspace heading, brand row and a correct pod-count badge per role', async () => {
    fetchContexts.mockResolvedValue([pod('only', 'lead'), ...members]);
    render(<SelectContextPage />);
    expect(await screen.findByRole('heading', { name: 'Select your workspace' })).toBeInTheDocument();
    expect(screen.getByText('Choose a role and pod to continue.')).toBeInTheDocument();
    expect(screen.getByTestId('brand-row')).toHaveTextContent('THCTeam Health Check');
    expect(within(screen.getByTestId('role-section-lead')).getByText('1 pod')).toBeInTheDocument();
    expect(within(screen.getByTestId('role-section-member')).getByText('5 pods')).toBeInTheDocument();
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
  });

  it('preselects the only pod of a role', async () => {
    fetchContexts.mockResolvedValue([pod('only', 'lead'), ...members]);
    render(<SelectContextPage />);
    expect(await screen.findByLabelText('Team Lead pod')).toHaveValue('only');
    expect(continueButton()).toBeEnabled();
  });

  it('lets an organization role continue without a pod', async () => {
    fetchContexts.mockResolvedValue([org, ...leads]);
    const user = userEvent.setup();
    render(<SelectContextPage />);
    await screen.findByLabelText('Team Lead pod');
    expect(screen.queryByLabelText('Organization pod')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /^Organization/ }));
    await user.click(continueButton());
    await waitFor(() => expect(selectContext).toHaveBeenCalledWith(org));
    expect(mockRouter.replace).toHaveBeenCalledWith('/manager');
  });

  it('opens a single context without showing the chooser', async () => {
    fetchContexts.mockResolvedValue([pod('solo', 'member')]);
    render(<SelectContextPage />);
    await waitFor(() => expect(selectContext).toHaveBeenCalledTimes(1));
    expect(screen.queryByLabelText('User pod')).not.toBeInTheDocument();
  });

  it('shows the no-access state', async () => {
    fetchContexts.mockResolvedValue([]);
    render(<SelectContextPage />);
    expect(await screen.findByTestId('no-contexts')).toBeInTheDocument();
    expect(selectContext).not.toHaveBeenCalled();
  });

  it('shows a loading state before contexts arrive', () => {
    fetchContexts.mockReturnValue(new Promise(() => {}));
    render(<SelectContextPage />);
    expect(screen.getByText(/opening your dashboard/i)).toBeInTheDocument();
  });

  it('shows an error when contexts fail to load, and an error when opening is refused', async () => {
    fetchContexts.mockRejectedValue(new Error('boom'));
    const { unmount } = render(<SelectContextPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load your teams/i);
    unmount();

    fetchContexts.mockResolvedValue([...members, ...leads]);
    selectContext.mockRejectedValue(new Error('You do not have access to this team.'));
    const user = userEvent.setup();
    render(<SelectContextPage />);
    await user.selectOptions(await screen.findByLabelText('Team Lead pod'), 'l1');
    await user.click(continueButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not have access/i);
  });
});
