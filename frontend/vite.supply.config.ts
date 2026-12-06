import {defineConfig} from 'vite';import base from './vite.config';
/** Isolated concurrent acceptance: source edits in other tasks must not hot-remount this test's active canvas. */
export default defineConfig({...base,server:{...base.server,hmr:false}});
