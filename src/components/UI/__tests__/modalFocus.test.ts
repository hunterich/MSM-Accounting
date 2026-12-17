import { describe, expect, it } from 'vitest';
import { trapTarget } from '../modalFocus';

const items = ['shop', 'file', 'back', 'import'];

describe('dialog focus trap', () => {
    it('lets Tab move normally between items inside the dialog', () => {
        expect(trapTarget(items, 'shop', false)).toBeNull();
        expect(trapTarget(items, 'import', true)).toBeNull();
    });

    it('wraps Tab from the last item to the first', () => {
        expect(trapTarget(items, 'import', false)).toBe('shop');
    });

    it('wraps Shift+Tab from the first item to the last', () => {
        expect(trapTarget(items, 'shop', true)).toBe('import');
    });

    it('pulls focus back in when it is outside the dialog', () => {
        expect(trapTarget(items, null, false)).toBe('shop');
        expect(trapTarget(items, 'page-button', true)).toBe('import');
    });

    it('does nothing when the dialog has no focusable items', () => {
        expect(trapTarget([], null, false)).toBeNull();
    });
});
