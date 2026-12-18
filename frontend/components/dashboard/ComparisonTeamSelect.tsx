'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { formatScore } from '@/lib/format';
import { MISSING_SCORE_CLASS, scoreBandBadgeClass } from '@/lib/dashboard/score-band-style';

export interface ComparisonTeamOption {
  teamId: string;
  teamName: string;
  overallHealth: number;
  /** False means the payload has no score. Omitted still uses overallHealth. */
  hasScore?: boolean;
  /** Excluded from selection and from Select all. The comparison list has none today. */
  disabled?: boolean;
}

interface ComparisonTeamSelectProps {
  teams: readonly ComparisonTeamOption[];
  selectedIds: readonly string[];
  onChange: (ids: string[]) => void;
}

function healthBadge(team: ComparisonTeamOption): { text: string; className: string } {
  if (team.hasScore === false || !Number.isFinite(team.overallHealth)) {
    return { text: 'Health score: N/A', className: MISSING_SCORE_CLASS };
  }
  return {
    text: `Health score: ${formatScore(team.overallHealth)}`,
    className: scoreBandBadgeClass(team.overallHealth),
  };
}

function isEligible(team: ComparisonTeamOption): boolean {
  return team.disabled !== true;
}

export default function ComparisonTeamSelect({ teams, selectedIds, onChange }: ComparisonTeamSelectProps) {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dropUp, setDropUp] = useState(false);
  const pendingChipFocus = useRef<string | 'search' | null>(null);
  const suppressSearchOpen = useRef(false);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return teams;
    return teams.filter((team) => team.teamName.toLowerCase().includes(needle));
  }, [teams, query]);

  useLayoutEffect(() => {
    if (!open || !controlRef.current) return;
    const rect = controlRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setDropUp(spaceBelow < 320 && spaceAbove > spaceBelow);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setQuery('');
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const searching = query.trim().length > 0;

  function selectAllEligible() {
    const next = [...selectedIds];
    const pool = searching ? filtered : teams;
    for (const team of pool) {
      if (isEligible(team) && !next.includes(team.teamId)) next.push(team.teamId);
    }
    onChange(next);
  }

  function toggle(teamId: string) {
    const team = teams.find((item) => item.teamId === teamId);
    if (!team || !isEligible(team)) return;
    if (selectedIds.includes(teamId)) onChange(selectedIds.filter((id) => id !== teamId));
    else onChange([...selectedIds, teamId]);
  }

  function remove(teamId: string, viaKeyboard: boolean) {
    const index = selectedIds.indexOf(teamId);
    const remaining = selectedIds.filter((id) => id !== teamId);
    // A pointer click focuses the × before onClick. Moving focus from there
    // leaves the next chip's round focus ring visible. Keyboard activation
    // (detail 0) still needs a new focus target once this button unmounts.
    if (viaKeyboard) {
      const button = document.activeElement;
      if (button instanceof HTMLButtonElement && button.dataset.teamId === teamId) {
        pendingChipFocus.current = remaining[index] ?? remaining[index - 1] ?? 'search';
      }
    }
    onChange(remaining);
  }

  useEffect(() => {
    const target = pendingChipFocus.current;
    if (target == null) return;
    pendingChipFocus.current = null;
    if (target === 'search') focusSearchWithoutOpening();
    else document.getElementById(`${listboxId}-chip-${target}`)?.focus();
  }, [selectedIds, listboxId]);

  function focusSearchWithoutOpening() {
    const search = searchRef.current;
    if (!search || document.activeElement === search) return;
    suppressSearchOpen.current = true;
    search.focus();
  }

  function openFromSearch() {
    if (suppressSearchOpen.current) {
      suppressSearchOpen.current = false;
      return;
    }
    setOpen(true);
  }

  function focusOption(teamId: string) {
    const node = optionRefs.current[teamId];
    node?.focus();
    if (typeof node?.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
  }

  function moveActive(event: KeyboardEvent, currentId: string | null, delta: number) {
    const ids = filtered.map((team) => team.teamId);
    if (ids.length === 0) return;
    const index = currentId == null ? -1 : ids.indexOf(currentId);
    const next = delta > 0
      ? ids[Math.min(index + 1, ids.length - 1)]
      : ids[Math.max(index < 0 ? 0 : index - 1, 0)];
    event.preventDefault();
    focusOption(next);
  }

  function onListKeyDown(event: KeyboardEvent<HTMLElement>) {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'a') {
      event.preventDefault();
      selectAllEligible();
      return;
    }
    const current = event.target instanceof HTMLElement && event.target.dataset.teamId
      ? event.target.dataset.teamId
      : null;
    if (event.key === 'ArrowDown') moveActive(event, current, 1);
    else if (event.key === 'ArrowUp') moveActive(event, current, -1);
    else if (event.key === 'Home') {
      event.preventDefault();
      if (filtered[0]) focusOption(filtered[0].teamId);
    } else if (event.key === 'End') {
      event.preventDefault();
      const last = filtered[filtered.length - 1];
      if (last) focusOption(last.teamId);
    } else if (event.key === ' ' && current) {
      event.preventDefault();
      toggle(current);
    }
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && filtered[0]) {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        window.requestAnimationFrame(() => focusOption(filtered[0].teamId));
        return;
      }
      focusOption(filtered[0].teamId);
    }
  }

  function onPopupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    setOpen(false);
    focusSearchWithoutOpening();
  }

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    const activeId = active instanceof HTMLElement && active.getAttribute('role') === 'option'
      ? active.dataset.teamId
      : undefined;
    if (!activeId || filtered.some((team) => team.teamId === activeId)) return;
    if (filtered[0]) focusOption(filtered[0].teamId);
    else searchRef.current?.focus();
  }, [open, filtered]);

  return (
    <div ref={rootRef} className="max-w-full" onKeyDown={onPopupKeyDown}>
      <div className="relative w-full max-w-[min(28rem,100%)]">
        <div
          ref={controlRef}
          className="flex w-full items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 focus-within:border-transparent focus-within:ring-2 focus-within:ring-indigo-500"
        >
          <input
            ref={searchRef}
            id={`${listboxId}-search`}
            type="search"
            role="combobox"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setOpen(true);
            }}
            onFocus={openFromSearch}
            onClick={openFromSearch}
            onKeyDown={onSearchKeyDown}
            placeholder="Search teams…"
            aria-label="Search teams"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            data-testid="comparison-team-search"
            className="min-w-0 flex-1 border-0 bg-transparent py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-0"
          />
          <span data-testid="comparison-selected-count" className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
            {selectedIds.length} selected
          </span>
          <button
            type="button"
            data-testid="comparison-team-toggle"
            aria-label={open ? 'Close team list' : 'Open team list'}
            aria-expanded={open}
            aria-controls={listboxId}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setOpen((value) => !value)}
            className="rounded p-1 text-gray-500 hover:text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        </div>

        {open && (
          <div
            className={`absolute left-0 z-30 w-full max-h-[min(24rem,calc(100vh-6rem))] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg ${dropUp ? 'bottom-full mb-1' : 'top-full mt-1'}`}
            data-testid="comparison-team-popup"
          >
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2">
              <button
                type="button"
                data-testid="comparison-select-all"
                onClick={selectAllEligible}
                className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
              >
                {searching ? 'Select all matching' : 'Select all'}
              </button>
              <button
                type="button"
                data-testid="comparison-clear"
                onClick={() => onChange([])}
                className="text-sm font-medium text-indigo-600 hover:text-indigo-800"
              >
                Clear
              </button>
            </div>
          <div
            id={listboxId}
            role="listbox"
            aria-multiselectable="true"
            aria-label="Select teams to compare"
            tabIndex={-1}
            data-testid="comparison-team-listbox"
            onKeyDown={onListKeyDown}
            className="max-h-60 overflow-y-auto p-1"
          >
            {filtered.length === 0 ? (
              <p data-testid="comparison-no-match" className="px-3 py-6 text-center text-sm text-gray-500">
                {teams.length === 0 ? 'No teams to compare' : 'No teams match your search'}
              </p>
            ) : filtered.map((team) => {
              const selected = selectedIds.includes(team.teamId);
              const eligible = isEligible(team);
              const badge = healthBadge(team);
              return (
                <div
                  key={team.teamId}
                  ref={(node) => { optionRefs.current[team.teamId] = node; }}
                  id={`${listboxId}-option-${team.teamId}`}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={eligible ? undefined : true}
                  tabIndex={-1}
                  data-team-id={team.teamId}
                  data-testid={`comparison-option-${team.teamId}`}
                  onClick={() => toggle(team.teamId)}
                  onKeyDown={(event) => {
                    onListKeyDown(event);
                    if (event.key !== 'Escape') event.stopPropagation();
                  }}
                  className={`flex w-full cursor-pointer items-start gap-3 rounded-md px-3 py-2 text-left text-sm focus:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                    selected ? 'bg-indigo-50 text-gray-900' : 'text-gray-800 hover:bg-gray-50'
                  } ${eligible ? '' : 'cursor-not-allowed opacity-50'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border ${
                      selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-300 bg-white'
                    }`}
                  >
                    {selected ? <Check className="h-3 w-3" /> : null}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{team.teamName}</span>
                  <span className={`mt-0.5 inline-flex max-w-full shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}>
                    {badge.text}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        )}
      </div>

      {selectedIds.length > 0 && (
        <ul className="mt-2 flex w-full max-w-full flex-wrap gap-2" data-testid="comparison-selected-chips">
          {selectedIds.map((id) => {
            const team = teams.find((item) => item.teamId === id);
            const name = team?.teamName ?? id;
            return (
              <li key={id} className="max-w-full">
                <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-800">
                  <span className="min-w-0 break-words">{name}</span>
                  <button
                    id={`${listboxId}-chip-${id}`}
                    type="button"
                    data-team-id={id}
                    aria-label={`Remove ${name}`}
                    onClick={(event) => remove(id, event.detail === 0)}
                    className="rounded-full p-0.5 text-indigo-700 hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
