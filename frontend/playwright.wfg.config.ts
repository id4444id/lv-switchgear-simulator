import {defineConfig} from '@playwright/test';import base from './playwright.supply.config';
export default defineConfig({...base,testMatch:['five-prevention-flow.spec.ts','five-prevention-negative.spec.ts'],outputDir:'../docs/diagnostic-evidence/wf-final-g',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/wf-final-g/results.json'}]]});
