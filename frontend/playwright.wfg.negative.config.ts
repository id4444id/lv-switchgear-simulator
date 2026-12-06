import {defineConfig} from '@playwright/test';import base from './playwright.wfg.config';
export default defineConfig({...base,testMatch:'five-prevention-negative.spec.ts',outputDir:'../docs/diagnostic-evidence/wf-final-g/negative',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/wf-final-g/negative-results.json'}]]});
