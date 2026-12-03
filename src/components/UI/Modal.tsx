import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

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
}

const Modal = ({ isOpen, onClose, title, children, size = 'md' }: ModalProps): React.ReactElement | null => {
    const root = useRef<HTMLDivElement>(null);
    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; }, [onClose]);
    useEffect(() => {
        if (!isOpen) return;
        const handleEsc = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
            const modals = document.querySelectorAll('[data-app-modal]');
            if (modals[modals.length - 1] !== root.current) return;
            e.preventDefault();
            close.current();
        };
        window.addEventListener('keydown', handleEsc, true);
        return () => window.removeEventListener('keydown', handleEsc, true);
    }, [isOpen]);
    if (!isOpen) return null;

    return (
        <div ref={root} data-app-modal className="fixed inset-0 bg-black/50 flex items-center justify-center z-[1000] backdrop-blur-[2px]" onClick={onClose}>
            <div
                className={`bg-neutral-0 rounded-xl w-[90%] max-h-[90vh] flex flex-col shadow-lg animate-modal-slide-in ${sizeClasses[size] || sizeClasses.md}`}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="px-6 py-5 border-b border-neutral-200 flex justify-between items-center">
                    <h2 className="text-xl font-semibold m-0">{title}</h2>
                    <button
                        type="button"
                        aria-label="Close dialog"
                        onClick={onClose}
                        className="bg-transparent border-none cursor-pointer text-neutral-600 p-1 rounded inline-flex items-center justify-center hover:bg-neutral-100 transition-colors duration-200"
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="p-6 overflow-y-auto">
                    {children}
                </div>
            </div>
        </div>
    );
};

export default Modal;
