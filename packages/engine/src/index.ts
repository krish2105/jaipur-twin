import { REVISION } from 'three';

export * from './api';

/** The three.js release this engine is built against, for example "187". Pinned in package.json. */
export const THREE_REVISION: string = REVISION;
