import { DEFAULT_SCOPE, REPORT_SCOPES, isReportScope, type ReportScope } from '@blunderman/core/scope';

export { DEFAULT_SCOPE, REPORT_SCOPES, isReportScope, type ReportScope };

export const SCOPE_ORDER: ReportScope[] = ['last100', 'last500', 'months3'];

const STORAGE_KEY = 'blunderman.scope';

/** The setting chosen last time, kept in this browser; storage can be missing or blocked, so failures fall back quietly. */
export function rememberedScope(): ReportScope {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isReportScope(value) ? value : DEFAULT_SCOPE;
  } catch {
    return DEFAULT_SCOPE;
  }
}

export function rememberScope(scope: ReportScope): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, scope);
  } catch {
    // Not remembering is fine.
  }
}

/** "your last 100 games", "your last 500 games", "your games from the last 3 months (up to 500)". */
export function scopeDescription(scope: ReportScope, owner = 'your'): string {
  const { max, months } = REPORT_SCOPES[scope];
  return months === null ? `${owner} last ${max} games` : `${owner} games from the last ${months} months (up to ${max})`;
}
