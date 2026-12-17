import React, { useState, useEffect, useLayoutEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { Search, ChevronDown, Check, Plus } from 'lucide-react';
import { rankOptions } from './searchableSelectMatch';

interface SearchableOption {
    value: string;
    label: string;
    subLabel?: string | number;
}

interface SearchableSelectProps {
    options: SearchableOption[];
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    label?: React.ReactNode;
    onAddNew?: (term: string) => void;
    /** Always-visible action under the list; receives whatever the user has typed in the search box. */
    footerAction?: { label: string; onAction: (term: string) => void };
    disabled?: boolean;
    className?: string;
    /** Render the menu in a fixed-position layer on <body> so a scrolling or
     *  overflow-hidden parent (e.g. a list inside a modal) can't clip it.
     *  Opens upward when there isn't room below. */
    portal?: boolean;
    /**
     * Make the closed control reachable by keyboard: Tab focuses it, Enter,
     * Space or ArrowDown opens the list, Enter in the search box picks the
     * top match. Off by default so existing forms keep their tab order.
     */
    focusable?: boolean;
    /** Accessible name for the focusable control (defaults to the placeholder). */
    ariaLabel?: string;
    /** Receives the control element, e.g. for a dialog's initial focus. */
    triggerRef?: React.RefObject<HTMLDivElement | null>;
}

const MENU_MAX = 320; // px — search box + list

const SearchableSelect = ({ options, value, onChange, placeholder = "Select...", label, onAddNew, footerAction, disabled = false, className = '', portal = false, focusable = false, ariaLabel, triggerRef: externalTriggerRef }: SearchableSelectProps): React.ReactElement => {
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const wrapperRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
    const menuId = useId();

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            if (wrapperRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            setIsOpen(false);
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [wrapperRef]);

    // Portal mode: pin the menu to the trigger and follow it while any
    // ancestor scrolls or the window resizes.
    useLayoutEffect(() => {
        if (!portal || !isOpen) return;
        const place = () => {
            const r = triggerRef.current?.getBoundingClientRect();
            if (!r) return;
            const below = window.innerHeight - r.bottom;
            const openUp = below < MENU_MAX && r.top > below;
            setMenuStyle({
                position: 'fixed',
                left: r.left,
                width: Math.max(r.width, 320),
                ...(openUp ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
            });
        };
        place();
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        return () => {
            window.removeEventListener('scroll', place, true);
            window.removeEventListener('resize', place);
        };
    }, [portal, isOpen]);

    useEffect(() => {
        if (isOpen) {
            setSearchTerm('');
        }
    }, [isOpen]);

    const filteredOptions = rankOptions(options, searchTerm);

    const selectedOption = options.find(opt => opt.value === value);

    const setTriggerRef = (el: HTMLDivElement | null): void => {
        triggerRef.current = el;
        if (externalTriggerRef) externalTriggerRef.current = el;
    };

    const handleSelect = (val: string): void => {
        onChange(val);
        setIsOpen(false);
        setSearchTerm('');
        if (focusable) triggerRef.current?.focus();
    };

    const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
        if (disabled || isOpen) return;
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
            e.preventDefault();
            setIsOpen(true);
        }
    };

    // Keyboard inside the open list's search box (focusable mode only).
    // Enter picks the top match. Escape closes the list and returns to the
    // control without closing a surrounding dialog. Tab closes the list and
    // moves on from the control; Shift+Tab closes it and stays on the control.
    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
        if (e.key === 'Enter' && filteredOptions[0]) {
            e.preventDefault();
            handleSelect(filteredOptions[0].value);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setIsOpen(false);
            triggerRef.current?.focus();
        } else if (e.key === 'Tab') {
            setIsOpen(false);
            // A surrounding dialog already wrapped focus to its other end.
            if (e.nativeEvent.defaultPrevented) return;
            triggerRef.current?.focus();
            if (e.shiftKey) e.preventDefault();
        }
    };

    const handleAddNew = (): void => {
        if (onAddNew && searchTerm) {
            onAddNew(searchTerm);
            setIsOpen(false);
            setSearchTerm('');
        }
    };

    return (
        <div className={`mb-4 relative ${className}`} ref={wrapperRef}>
            {label && <label className="block mb-2 text-sm font-semibold text-neutral-700">{label}</label>}

            <div
                ref={setTriggerRef}
                onClick={() => !disabled && setIsOpen(!isOpen)}
                {...(focusable && {
                    tabIndex: disabled ? -1 : 0,
                    role: 'combobox',
                    'aria-haspopup': 'listbox' as const,
                    'aria-expanded': isOpen,
                    'aria-controls': isOpen ? menuId : undefined,
                    'aria-disabled': disabled || undefined,
                    'aria-label': ariaLabel ?? placeholder,
                    onKeyDown: handleTriggerKeyDown,
                })}
                className={`border rounded-md px-3 bg-neutral-0 flex justify-between items-center cursor-pointer min-h-10 transition-all duration-200 focus-visible:outline-2 focus-visible:outline-primary-500 focus-visible:outline-offset-1 ${isOpen ? 'shadow-[0_0_0_2px_var(--color-primary-100)] border-primary-500' : 'border-neutral-300'} ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
            >
                <span className={`text-[0.95rem] ${selectedOption ? 'text-neutral-800' : 'text-neutral-400'}`}>
                    {selectedOption ? selectedOption.label : placeholder}
                </span>
                <ChevronDown size={16} className="text-neutral-600" />
            </div>

            {isOpen && !disabled && (() => { const menu = (
                <div
                    ref={menuRef}
                    id={focusable ? menuId : undefined}
                    // Tells an enclosing focus-trapping dialog that this open list
                    // handles its own Tab and Escape (it may be portaled outside).
                    data-modal-popup={focusable ? '' : undefined}
                    style={portal ? menuStyle : undefined}
                    className={`${portal ? 'z-[1100]' : 'absolute top-full left-0 right-0 mt-1 z-[100]'} bg-neutral-0 border border-neutral-300 rounded-md shadow-lg`}
                >
                    <div className="p-2 border-b border-neutral-200">
                        <div className="relative flex items-center">
                            <Search size={14} className="absolute left-2 text-neutral-500" />
                            <input
                                type="text"
                                placeholder="Search..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                onKeyDown={focusable ? handleSearchKeyDown : undefined}
                                autoFocus
                                className="w-full py-1.5 px-2 pl-7 border border-neutral-300 rounded text-[0.9rem] outline-none focus:border-primary-500"
                            />
                        </div>
                    </div>

                    <div className={`${portal ? 'max-h-[260px]' : 'max-h-[200px]'} overflow-y-auto`}>
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map(opt => (
                                <div
                                    key={opt.value}
                                    onClick={() => handleSelect(opt.value)}
                                    className={`py-2 px-3 cursor-pointer text-[0.9rem] flex justify-between items-center hover:bg-neutral-50 ${selectedOption && selectedOption.value === opt.value ? 'bg-primary-50 text-primary-700' : ''}`}
                                >
                                    <div>
                                        <div className="font-medium">{opt.label}</div>
                                        {opt.subLabel && <div className="text-xs text-neutral-500">{opt.subLabel}</div>}
                                    </div>
                                    {selectedOption && selectedOption.value === opt.value && <Check size={14} className="text-primary-600" />}
                                </div>
                            ))
                        ) : (
                            <div className="p-1">
                                {onAddNew && searchTerm ? (
                                    <button
                                        onClick={handleAddNew}
                                        className="w-full p-2 border-none bg-primary-50 text-primary-700 cursor-pointer text-[0.9rem] rounded flex items-center justify-center gap-1.5 font-semibold hover:bg-primary-100"
                                    >
                                        <Plus size={14} /> Add new "{searchTerm}"
                                    </button>
                                ) : (
                                    <div className="p-3 text-center text-neutral-500 italic text-[0.9rem]">No results found</div>
                                )}
                            </div>
                        )}
                    </div>
                    {footerAction && (
                        <div className="border-t border-neutral-200">
                            <button
                                type="button"
                                onClick={() => { const term = searchTerm.trim(); setIsOpen(false); footerAction.onAction(term); }}
                                className="w-full px-3 py-2 text-left text-[0.85rem] text-primary-600 font-medium flex items-center gap-1.5 hover:bg-primary-50 transition-colors"
                            >
                                <Plus size={13} /> {footerAction.label}
                            </button>
                        </div>
                    )}
                </div>
            ); return portal ? createPortal(menu, document.body) : menu; })()}
        </div>
    );
};

export default SearchableSelect;
