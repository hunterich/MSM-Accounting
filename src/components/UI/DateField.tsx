import React, { useEffect, useId, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatDateLong, parseDateText } from '../../utils/dateText';

interface DateFieldProps {
    /** Business day as `YYYY-MM-DD` (or '' when empty). */
    value: string;
    onChange: (value: string) => void;
    /** Accessible name of the text box. */
    'aria-label'?: string;
    id?: string;
    className?: string;
    /**
     * Told whenever the typed text turns unreadable (true) or readable again
     * (false), and false when the field goes away, so a form can block its
     * submit while a date is wrong.
     */
    onValidityChange?: (invalid: boolean) => void;
}

/**
 * Date input that always reads unambiguously (`7 Dec 2026`), unlike a native
 * date input, which shows the browser locale's order (12/07/2026 in en-US).
 * Users can type `7 Dec 2026`, `07/12/2026` (day first) or `2026-12-07`, or
 * open the browser's calendar with the button. The value stays `YYYY-MM-DD`.
 * Unreadable text stays in the box with an error, and `value` keeps the last
 * good date; the form must not run on it (see `onValidityChange`).
 */
const DateField = ({ value, onChange, 'aria-label': ariaLabel, id, className = '', onValidityChange }: DateFieldProps): React.ReactElement => {
    const [draft, setDraft] = useState(() => formatDateLong(value));
    const [editing, setEditing] = useState(false);
    const picker = useRef<HTMLInputElement>(null);
    const hintId = useId();

    // Follow outside changes (presets, reset, the calendar) unless the user is
    // mid-typing. Only a new value counts: leaving the box must not put the
    // old date back over text the user typed.
    const syncedValue = useRef(value);
    useEffect(() => {
        if (value === syncedValue.current) return;
        syncedValue.current = value;
        if (!editing) setDraft(formatDateLong(value));
    }, [value, editing]);

    const parsed = draft.trim() === '' ? null : parseDateText(draft);
    const invalid = draft.trim() !== '' && parsed === null;

    const reportValidity = useRef(onValidityChange);
    useEffect(() => { reportValidity.current = onValidityChange; }, [onValidityChange]);
    useEffect(() => { reportValidity.current?.(invalid); }, [invalid]);
    useEffect(() => () => reportValidity.current?.(false), []);

    const openPicker = () => {
        const el = picker.current;
        if (!el) return;
        try {
            el.showPicker();
        } catch {
            el.focus();
            el.click();
        }
    };

    return (
        <div className={`relative ${className}`}>
            <input
                id={id}
                type="text"
                inputMode="text"
                autoComplete="off"
                aria-label={ariaLabel}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? hintId : undefined}
                placeholder="e.g. 7 Dec 2026"
                value={draft}
                onFocus={() => setEditing(true)}
                onChange={(e) => {
                    setDraft(e.target.value);
                    const next = parseDateText(e.target.value);
                    if (next && next !== value) onChange(next);
                }}
                onBlur={() => {
                    setEditing(false);
                    // Keep unreadable text (and its error) in view rather than
                    // quietly putting the old date back; tidy readable text.
                    if (!invalid) setDraft(formatDateLong(parsed ?? value));
                }}
                className={`block w-full pl-3 pr-10 text-sm leading-normal bg-neutral-0 border rounded-md h-10 focus:outline-0 ${invalid ? 'border-danger-500 focus:border-danger-500' : 'border-neutral-300 focus:border-primary-500'}`}
            />
            <button
                type="button"
                aria-label="Open calendar"
                onClick={openPicker}
                className="absolute right-1 top-1 h-8 w-8 inline-flex items-center justify-center rounded text-neutral-600 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-primary-500"
            >
                <Calendar size={16} />
            </button>
            {/* The browser calendar, anchored under the field; never shown as a field itself. */}
            <input
                ref={picker}
                type="date"
                tabIndex={-1}
                aria-hidden="true"
                value={value}
                onChange={(e) => {
                    if (!e.target.value) return;
                    setDraft(formatDateLong(e.target.value)); // replaces any bad typed text, even for the same day
                    onChange(e.target.value);
                }}
                className="absolute left-0 bottom-0 w-full h-0 p-0 border-0 opacity-0 pointer-events-none"
            />
            {invalid && (
                <p id={hintId} className="mt-1 text-xs text-danger-600">Use a date like 7 Dec 2026 or 07/12/2026 (day first).</p>
            )}
        </div>
    );
};

export default DateField;
