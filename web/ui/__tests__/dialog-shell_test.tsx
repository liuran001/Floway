import { act, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, test } from 'vitest';

import { DialogShell } from '../src/dialog-shell';
import { Button, DialogTitle } from '@floway-dev/web-winui';
import { renderInApp } from '@floway-dev/web-winui/testing';

function Page() {
  const [open, setOpen] = useState({ outer: false, inner: false });
  const [hasOpener, setHasOpener] = useState(true);
  const closeAll = () => setOpen({ outer: false, inner: false });
  return <>
    <Button onClick={() => setOpen({ outer: true, inner: false })}>Open outer</Button>
    <Button onClick={closeAll}>Close both</Button>
    <Button onClick={() => setHasOpener(false)}>Remove opener</Button>
    <DialogShell
      actions={<Button onClick={closeAll}>Close outer</Button>}
      onOpenChange={() => undefined}
      open={open.outer}
      title={<DialogTitle>Outer</DialogTitle>}
    >
      {hasOpener && <Button onClick={() => setOpen({ outer: true, inner: true })}>Open inner</Button>}
    </DialogShell>
    <DialogShell
      actions={<Button onClick={() => setOpen({ outer: true, inner: false })}>Close inner</Button>}
      onOpenChange={() => undefined}
      open={open.inner}
      title={<DialogTitle>Inner</DialogTitle>}
    >
      <input aria-label="Name" autoFocus />
    </DialogShell>
  </>;
}

const button = (name: string) => screen.getByRole('button', { hidden: true, name });

// Leaves the focus where it is, as something other than a press would.
const trigger = (name: string) => act(async () => { button(name).click(); });

const press = async (name: string) => {
  button(name).focus();
  await trigger(name);
};

const openBoth = async () => {
  renderInApp(<Page />);
  await press('Open outer');
  await press('Open inner');
  const inner = button('Close inner').closest('[role="dialog"]');
  await waitFor(() => expect(inner?.contains(document.activeElement)).toBe(true));
};

test('gives the focus back to what opened a dialog, also inside of another dialog', async () => {
  await openBoth();
  await press('Close inner');
  expect(document.activeElement).toBe(button('Open inner'));
  await press('Close outer');
  expect(document.activeElement).toBe(button('Open outer'));
});

test('gives the focus back to the page when nested dialogs close at once', async () => {
  await openBoth();
  await trigger('Close both');
  expect(document.activeElement).toBe(button('Open outer'));
});

test('gives the focus to the outer dialog when what opened the inner one is gone', async () => {
  await openBoth();
  const outer = button('Open inner').closest('[role="dialog"]');
  await trigger('Remove opener');
  await press('Close inner');
  expect(document.activeElement).toBe(outer);
});

test('leaves the focus where it has gone on to', async () => {
  await openBoth();
  const elsewhere = document.body.appendChild(document.createElement('button'));
  elsewhere.focus();
  await trigger('Close both');
  expect(document.activeElement).toBe(elsewhere);
  elsewhere.remove();
});
