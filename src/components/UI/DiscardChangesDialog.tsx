import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguageStore } from '../../stores/useLanguageStore';
import { translate } from '../../i18n/language';
import Button from './Button';

function DiscardChangesDialog({ onCancel, onDiscard }: { onCancel: () => void; onDiscard: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const language = useLanguageStore(state => state.language) ?? 'en';
    const t = (text: string) => translate(language, text);

    useEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, []);

    const keepEditing = () => {
        dialog.current?.close();
        onCancel();
    };

    return createPortal(
        <dialog
            ref={dialog}
            aria-labelledby="discard-changes-title"
            aria-describedby="discard-changes-message"
            className="m-auto w-[min(90vw,28rem)] rounded-xl bg-neutral-0 p-6 text-neutral-800 shadow-xl backdrop:bg-black/50"
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                keepEditing();
            }}
            onCancel={event => { event.preventDefault(); keepEditing(); }}
        >
            <h2 id="discard-changes-title" className="m-0 text-xl font-semibold">{t('Unsaved changes')}</h2>
            <p id="discard-changes-message" className="mt-3 text-sm text-neutral-600">{t('Your changes will be lost if you continue.')}</p>
            <div className="mt-5 flex justify-end gap-2">
                <Button text={t('Keep editing')} variant="secondary" onClick={keepEditing} autoFocus />
                <Button text={t('Discard changes')} variant="dangerSolid" onClick={onDiscard} />
            </div>
        </dialog>,
        document.body,
    );
}

export function useDiscardChanges() {
    const [pending, setPending] = useState<(() => void) | null>(null);
    return {
        close: (dirty: boolean, action: () => void) => {
            if (dirty) setPending(() => action);
            else action();
        },
        dialog: pending && (
            <DiscardChangesDialog
                onCancel={() => setPending(null)}
                onDiscard={() => {
                    setPending(null);
                    pending();
                }}
            />
        ),
    };
}

export function useWarnBeforeUnload(dirty: boolean) {
    useEffect(() => {
        if (!dirty) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = true;
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);
}
