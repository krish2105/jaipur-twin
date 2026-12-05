import { REVISION } from 'three';

export * from './api';
export { createEngine } from './engine';

/** The three.js release this engine is built against, for example "187". Pinned in package.json. */
export const THREE_REVISION: string = REVISION;
