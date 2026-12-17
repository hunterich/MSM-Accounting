interface Props {
    resource: string;
    retry: () => void;
    retrying?: boolean;
}

/** A failed fetch is not an empty or zero-result query. */
export default function DataLoadError({ resource, retry, retrying = false }: Props) {
    return (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <span role="alert">Could not load {resource}.</span>
            <button type="button" className="btn btn-secondary" onClick={retry} disabled={retrying}>
                {retrying ? 'Retrying…' : 'Retry'}
            </button>
        </div>
    );
}
