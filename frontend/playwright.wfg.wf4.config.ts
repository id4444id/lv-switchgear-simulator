import {defineConfig} from '@playwright/test';import base from './playwright.wfg.config';
export default defineConfig({...base,testMatch:'five-prevention-flow.spec.ts',grep:/WF4_BACKFEED/,outputDir:'../docs/diagnostic-evidence/wf-final-g/wf4-renewed',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/wf-final-g/wf4-renewed-results.json'}]]});
