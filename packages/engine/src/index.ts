import { REVISION } from 'three';

export * from './api';
export { createEngine } from './engine';
/** The Walled City pink scene token (the same value as --jaipur-pink in the web app's tokens.css). */
export { JAIPUR_PINK } from './look';

/** The three.js release this engine is built against, for example "187". Pinned in package.json. */
export const THREE_REVISION: string = REVISION;
