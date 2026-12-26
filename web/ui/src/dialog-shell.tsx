import type { DialogProps } from '@fluentui/react-components';
import { useEffect, useInsertionEffect, useRef, type ReactNode } from 'react';

import { ScrollArea } from './scroll-area';
import { Dialog, DialogBody, DialogContent, DialogSurface, mergeClasses } from '@floway-dev/web-winui';

// The measures a dialog can take, each one a rule in
// ../../winui/controls/dialog.css.ts. The prop's type is read off this record,
// so a call site asks for a measure by name and cannot state a length.
const surfaceWidthClasses = {
  standard: '',
  editor: 'floway-dialog-shell--editor',
};

const SURFACE_SELECTOR = '[role="dialog"], [role="alertdialog"]';

// ContentDialog saves the focused element as it opens and focuses it again as it
// starts to close:
// https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/dxaml/xcp/dxaml/lib/ContentDialog_Partial.cpp#L580-L596
// https://github.com/microsoft/microsoft-ui-xaml/blob/188f602b27cdb47572b28c380e9c087b02e1ccee/dxaml/xcp/dxaml/lib/ContentDialog_Partial.cpp#L1984-L1995
//
// Fluent does it only for a dialog opened by a DialogTrigger. Without it a
// dialog that another one was opened from stays inactive for Tabster, which then
// takes the focus out of it 100 ms after a click on anything in it.
const useFocusReturn = (open: boolean) => {
  const opener = useRef<{ element: HTMLElement; surface: HTMLElement | null } | null>(null);
  // Runs before React applies autoFocus and Fluent focuses the surface, both of
  // which have happened by the time of any other effect of this component.
  useInsertionEffect(() => {
    if (!open) return;
    const element = document.activeElement;
    opener.current = element instanceof HTMLElement && element !== document.body
      ? { element, surface: element.closest<HTMLElement>(SURFACE_SELECTOR) }
      : null;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    return () => {
      const { activeElement } = document;
      // Focus that has already gone on to the page stays there. In another
      // dialog it has not: that one is closing along with this one.
      if (activeElement !== null && activeElement !== document.body && activeElement.closest(SURFACE_SELECTOR) === null) return;
      const { element, surface } = opener.current ?? {};
      element?.focus({ preventScroll: true });
      // The opener may be gone or disabled by now; its dialog is still there.
      if (surface && document.activeElement !== element) surface.focus({ preventScroll: true });
    };
  }, [open]);
};

// Fluent can only animate a dialog out while the surface is still mounted, so
// `open` is a prop: a shell hard-coded to `open` and closed by unmounting leaves
// the exit no frames to run in.
export function DialogShell({ actions, children, onExited, onOpenChange, onSubmit, open, surfaceClassName, title, width = 'standard' }: {
  actions: ReactNode;
  children: ReactNode;
  /**
   * Runs once the surface has finished animating out. A caller whose
   * confirmation destroys the tree the dialog lives in does the deed here:
   * closing and destroying in one handler is one React commit, and the exit
   * never gets to start.
   */
  onExited?: (() => void) | undefined;
  onOpenChange: NonNullable<DialogProps['onOpenChange']>;
  onSubmit?: (() => void) | undefined;
  open: boolean;
  surfaceClassName?: string | undefined;
  title: ReactNode;
  width?: keyof typeof surfaceWidthClasses | undefined;
}) {
  useFocusReturn(open);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      surfaceMotion={{ onMotionFinish: (_, data) => { if (data.direction === 'exit') onExited?.(); } }}
    >
      <DialogSurface
        className={mergeClasses('floway-dialog-shell !m-auto', surfaceWidthClasses[width], surfaceClassName)}
      >
        <form
          className="floway-dialog-shell__form"
          onSubmit={e => {
            e.preventDefault();
            onSubmit?.();
          }}
        >
          <DialogBody className="floway-dialog-shell__body">
            {title}
            <DialogContent className="floway-dialog-shell__content">
              <ScrollArea axes="vertical" className="floway-dialog-shell__scroller h-full min-h-0" contentClassName="grid gap-4" viewportClassName="floway-dialog-shell__scrollport">
                {children}
              </ScrollArea>
            </DialogContent>
            {actions}
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
