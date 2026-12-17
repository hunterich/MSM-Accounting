import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { focusableWithin, trapTarget } from './modalFocus';

const sizeClasses: Record<string, string> = {
    sm: 'max-w-[400px]',
    md: 'max-w-[600px]',
    lg: 'max-w-[800px]',
    xl: 'max-w-[1200px]',
};

interface ModalProps {
    isOpen: boolean;
    onClose: () => void;
    title?: React.ReactNode;
    children?: React.ReactNode;
    size?: 'sm' | 'md' | 'lg' | 'xl';
    /** Pinned below the scrolling body, so totals and the main action stay in view. */
    footer?: React.ReactNode;
    /**
     * Keep keyboard focus inside the dialog: focus `initialFocusRef` (or the first
     * focusable element) on open, wrap Tab/Shift+Tab, and return focus to the
     * element that opened it on close.
     */
    trapFocus?: boolean;
    initialFocusRef?: React.RefObject<HTMLElement | null>;
}

const isTopmostModal = (el: HTMLElement | null): boolean => {
    const modals = document.querySelectorAll('[data-app-modal]');
    return modals[modals.length - 1] === el;
};

/** Focus is inside an open dropdown list that handles its own Tab/Escape. */
const inOpenPopup = (el: Element | null): boolean => Boolean(el?.closest('[data-modal-popup]'));

const Modal = ({ isOpen, onClose, title, children, size = 'md', footer, trapFocus = false, initialFocusRef }: ModalProps): React.ReactElement | null => {
    const root = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const titleId = useId();
    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; }, [onClose]);
    useEffect(() => {
        if (!isOpen) return;
        const handleEsc = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
            if (inOpenPopup(document.activeElement)) return; // the open list closes itself first
            if (!isTopmostModal(root.current)) return;
            e.preventDefault();
            close.current();
        };
        window.addEventListener('keydown', handleEsc, true);
        return () => window.removeEventListener('keydown', handleEsc, true);
    }, [isOpen]);
    const initialFocus = useRef(initialFocusRef);
    useEffect(() => { initialFocus.current = initialFocusRef; }, [initialFocusRef]);
    useEffect(() => {
        if (!isOpen || !trapFocus) return;
        const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const frame = requestAnimationFrame(() => {
            const box = panel.current;
            if (!box) return;
            const target = initialFocus.current?.current ?? focusableWithin(box)[0] ?? box;
            target.focus();
        });
        const handleTab = (e: KeyboardEvent) => {
            const box = panel.current;
            if (e.key !== 'Tab' || !box || !isTopmostModal(root.current)) return;
            // An open dropdown list (possibly portaled outside the panel) closes
            // itself on Tab and moves on from its control. Only step in when
            // that control is the dialog's last stop and focus must wrap.
            const popup = document.activeElement?.closest('[data-modal-popup]');
            if (popup) {
                const owner = popup.id ? box.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(popup.id)}"]`) : null;
                if (e.shiftKey || !owner) return;
                const wrap = trapTarget(focusableWithin(box), owner, false);
                if (!wrap) return;
                e.preventDefault();
                wrap.focus();
                return;
            }
            const active = document.activeElement instanceof HTMLElement && box.contains(document.activeElement) ? document.activeElement : null;
            const items = focusableWithin(box);
            const target = items.length === 0 ? box : trapTarget(items, active, e.shiftKey);
            if (!target) return;
            e.preventDefault();
            target.focus();
        };
        document.addEventListener('keydown', handleTab, true);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('keydown', handleTab, true);
            if (opener?.isConnected) opener.focus();
        };
    }, [isOpen, trapFocus]);
    if (!isOpen) return null;

    return (
        <div ref={root} data-app-modal className="fixed inset-0 bg-black/50 flex items-center justify-center z-[1000] backdrop-blur-[2px]" onClick={onClose}>
            <div
                ref={panel}
                className={`bg-neutral-0 rounded-xl w-[90%] max-h-[90vh] flex flex-col shadow-lg animate-modal-slide-in ${sizeClasses[size] || sizeClasses.md}`}
                onClick={(e) => e.stopPropagation()}
                {...(trapFocus && { role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, tabIndex: -1 })}
            >
                <div className="px-6 py-5 border-b border-neutral-200 flex justify-between items-center shrink-0">
                    <h2 id={titleId} className="text-xl font-semibold m-0">{title}</h2>
                    <button
                        type="button"
                        aria-label="Close dialog"
                        onClick={onClose}
                        className="bg-transparent border-none cursor-pointer text-neutral-600 p-1 rounded inline-flex items-center justify-center hover:bg-neutral-100 transition-colors duration-200"
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="p-6 overflow-y-auto min-h-0">
                    {children}
                </div>

                {footer && (
                    <div className="px-6 py-4 border-t border-neutral-200 shrink-0">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    );
};

export default Modal;
