import { startTransition, StrictMode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { HydratedRouter } from 'react-router/dom';

import { startServiceWorker } from './service-worker';
import { installSecureContextCrypto } from '@floway-dev/web-lib';

// Runs before hydration loads the first route module, so that every call site
// past this point reads one `crypto.randomUUID` and one `crypto.subtle` —
// including on the plain-HTTP origins where a browser withholds them.
installSecureContextCrypto();

startServiceWorker();

// Dark Reader paints every page dark until its own code has loaded, which then
// takes this style away because ./root.tsx carries `darkreader-lock`. Hydration
// can begin before that and would take it for the document's first style.
// https://github.com/darkreader/darkreader/blob/ea142c7a5029df3fa38110c35a43539a3d126cf0/src/inject/dynamic-theme/index.ts#L880-L883
for (const style of document.querySelectorAll('.darkreader--fallback')) style.remove();

// A recoverable error is not recoverable here: React answers a hydration
// mismatch by rebuilding the document, silently dropping every node it did not
// create, which has switched OverlayScrollbars off app-wide. Rethrowing from
// its own task makes that uncaught, past every boundary. A browser extension
// editing the HTML before React loads trips it too; that is the intended trade.
startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <HydratedRouter />
    </StrictMode>,
    {
      onRecoverableError(error) {
        setTimeout(() => {
          throw error;
        });
      },
    },
  );
});
