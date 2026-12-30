import { useEffect } from 'react';

/** Browser unload events don't fire when a sidebar link changes routes. */
export function useDocumentGuard(unsaved: boolean, message: string) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    const followLink = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest('a[href]');
      if (!link || link.getAttribute('target') === '_blank' || link.hasAttribute('download')) return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', followLink, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', followLink, true);
    };
  }, [unsaved, message]);
}
