import {defineConfig} from '@playwright/test';import base from './playwright.wfg.config';
export default defineConfig({...base,grep:/WF4_BACKFEED (practice|exam)|带负荷隔离|选择另一柜|接地后相关|验电后母联|门开且隔离/,outputDir:'../docs/diagnostic-evidence/wf-final-g/remaining',reporter:[['list'],['json',{outputFile:'../docs/diagnostic-evidence/wf-final-g/remaining-results.json'}]]});
