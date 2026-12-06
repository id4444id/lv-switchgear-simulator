import {defineConfig} from '@playwright/test';import base from './playwright.supply.config';
export default defineConfig({...base,testMatch:'batch-c.spec.ts',outputDir:'../docs/diagnostic-evidence/batch-g-audit/batchc-playwright',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/batch-g-audit/batchc-results.json'}]]});
