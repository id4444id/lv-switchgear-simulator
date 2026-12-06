import {defineConfig} from '@playwright/test';import base from './playwright.wfg.negative.config';
export default defineConfig({...base,grep:/验电后母联/,outputDir:'../docs/diagnostic-evidence/wf-final-g/negative-current',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/wf-final-g/negative-current-results.json'}]]});
