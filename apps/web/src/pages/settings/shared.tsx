import type { Area } from '../../shell';

export const SCOPE_LABELS: Record<string, string> = {
  'mcp:read': 'Diary: read',
  'mcp:write': 'Diary: log and edit',
  'mcp:destroy': 'Diary: delete',
  'fitness:read': 'Fitness: read',
  'fitness:write': 'Fitness: log and edit',
  'fitness:destroy': 'Fitness: delete',
};

export const when = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
    : 'Never';

export const settingsPath = (area: Area) => `/${area}/settings` as const;
