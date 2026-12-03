export function printFilename(title: string | undefined, extension: 'pdf' | 'xls'): string {
    const base = (title || 'document')
        .trim()
        .replace(/[\\/:*?"<>|]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/\.(pdf|xls)$/i, '');
    return `${base || 'document'}.${extension}`;
}
