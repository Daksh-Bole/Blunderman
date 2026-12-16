'use client';

import { Fragment } from 'react';
import { REPORT_SCOPES, SCOPE_ORDER, type ReportScope } from '@/lib/scope';
import styles from './ScopePicker.module.css';

/** Which games a report covers: the last 100, the last 500, or the last three months. */
export function ScopePicker({ value, onChange, name, disabled = false }: { value: ReportScope; onChange: (scope: ReportScope) => void; name: string; disabled?: boolean }) {
  return (
    <fieldset className={`switch ${styles.picker}`} disabled={disabled}>
      <legend className="visually-hidden">Games in the report</legend>
      {SCOPE_ORDER.map((scope) => (
        <Fragment key={scope}>
          <input type="radio" id={`${name}-${scope}`} name={name} value={scope} checked={value === scope} onChange={() => onChange(scope)} />
          <label htmlFor={`${name}-${scope}`}>{REPORT_SCOPES[scope].label}</label>
        </Fragment>
      ))}
    </fieldset>
  );
}
