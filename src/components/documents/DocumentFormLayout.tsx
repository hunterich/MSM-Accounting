import React, { useLayoutEffect, useRef, useState } from 'react';
import DocumentActionBarV2, { type MoreItem, type SplitOption } from './DocumentActionBarV2';

/**
 * DocumentFormLayout — the two-column shell every document form shares:
 *   ┌───────────────────────────────────────────────┐
 *   │ DocumentActionBarV2 (back · title · actions)   │
 *   ├──────────────────────────────┬────────────────┤
 *   │ main (header, lines, costs)  │ rail (totals +  │
 *   │                              │ party context)  │
 *   └──────────────────────────────┴────────────────┘
 *
 * Host forms render their own `main` and `rail` content; this owns the layout
 * and the action bar wiring only. Keeps every form visually identical.
 *
 * Long documents: the action bar stays pinned to the top of the scrolling tab
 * so Save is always reachable, and its height is published as `--doc-bar-h`
 * so the rail and a host's line-item table header can stick just below it.
 * The rail sits beside the lines only from `xl` (1280px); narrower than that
 * it stacks underneath, because a 320px rail leaves the line table too narrow
 * and its number inputs clip (e.g. 500000 reads as 500).
 */

interface DocumentFormLayoutProps {
    title: string;
    statusLabel?: string;
    dirty?: boolean;
    onBack?: () => void;
    backLabel?: string;
    onHistory?: () => void;
    onPrint?: () => void;
    printDisabled?: boolean;
    onSaveDraft?: () => void;
    primaryLabel: string;
    primaryIcon?: React.ReactNode;
    onPrimary?: () => void;
    primaryOptions?: SplitOption[];
    saving?: boolean;
    /** Overflow menu — destructive actions (delete/void) live here. */
    moreItems?: MoreItem[];
    main: React.ReactNode;
    rail: React.ReactNode;
}

const DocumentFormLayout = ({
    title, dirty, onBack, backLabel, onHistory, onPrint, printDisabled,
    onSaveDraft, primaryLabel, primaryIcon, onPrimary, primaryOptions, saving,
    moreItems, main, rail,
}: DocumentFormLayoutProps): React.ReactElement => {
    const barRef = useRef<HTMLDivElement>(null);
    const [barHeight, setBarHeight] = useState(0);

    useLayoutEffect(() => {
        const bar = barRef.current;
        if (!bar) return undefined;
        const update = () => setBarHeight(Math.ceil(bar.getBoundingClientRect().height));
        update();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(bar);
        return () => observer.disconnect();
    }, []);

    return (
        <div className="w-full min-w-0" style={{ '--doc-bar-h': `${barHeight}px` } as React.CSSProperties}>
            {/* flow-root keeps the bar's bottom margin inside the opaque strip,
                so lines scrolling underneath never show through the gap. */}
            <div ref={barRef} className="sticky top-0 z-30 flow-root bg-neutral-100">
                <DocumentActionBarV2
                    title={title}
                    dirty={dirty}
                    onBack={onBack}
                    backLabel={backLabel}
                    onHistory={onHistory}
                    onPrint={onPrint}
                    printDisabled={printDisabled}
                    onSaveDraft={onSaveDraft}
                    primaryLabel={primaryLabel}
                    primaryIcon={primaryIcon}
                    onPrimary={onPrimary}
                    primaryOptions={primaryOptions}
                    saving={saving}
                    moreItems={moreItems}
                />
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-3 items-start">
                <div className="flex flex-col gap-3 min-w-0">{main}</div>
                <div className="flex flex-col gap-3 xl:sticky xl:top-[var(--doc-bar-h,0px)]">{rail}</div>
            </div>
        </div>
    );
};

export default DocumentFormLayout;
