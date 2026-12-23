// Small loader for standalone exports: answers the page's requests for files from inside the page.
import { installFiles } from './vfs.ts';

const lookup = installFiles((window as any).__AE_FILES__ ?? {}, new URL('.', location.href).href);
(window as any).__AE_LOOKUP__ = lookup;
