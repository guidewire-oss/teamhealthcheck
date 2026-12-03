'use client';

/**
 * Takes the user back to the team/role chooser to open a different context.
 * A plain anchor on purpose: the full page load drops all in-memory team data.
 */
export default function SwitchContextLink({ variant = 'button' }: { variant?: 'button' | 'menu' }) {
  const className =
    variant === 'menu'
      ? 'w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 flex items-center space-x-2'
      : 'flex items-center gap-2 px-4 py-2 bg-gray-50 text-gray-700 rounded-lg hover:bg-gray-100 transition-colors';
  return (
    <a href="/auth/select-context" data-testid="switch-context" className={className}>
      <span>Switch team / role</span>
    </a>
  );
}
