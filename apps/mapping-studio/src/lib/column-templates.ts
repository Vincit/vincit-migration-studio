import type { ColumnTemplate } from '@mms/studio-model';

const KEY = 'mms.columnTemplates';

/** Saved column templates. Browser storage may be blocked or empty; then there are simply none. */
export function loadTemplates(): ColumnTemplate[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((t): t is ColumnTemplate => typeof t === 'object' && t !== null && typeof (t as ColumnTemplate).name === 'string' && typeof (t as ColumnTemplate).columns === 'object' && (t as ColumnTemplate).columns !== null)
      : [];
  } catch {
    return [];
  }
}

/** Saves a template; one with the same name is replaced. Returns false when storage is not available. */
export function saveTemplate(template: ColumnTemplate): boolean {
  try {
    const rest = loadTemplates().filter((t) => t.name !== template.name);
    localStorage.setItem(KEY, JSON.stringify([...rest, template]));
    return true;
  } catch {
    return false;
  }
}
