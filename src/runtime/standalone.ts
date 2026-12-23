// Everything in one classic script, for exported pages that must work with no network at all.
import * as api from './index.ts';

(globalThis as any).AgenticEngine = api;
