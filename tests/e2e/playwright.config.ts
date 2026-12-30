import { defineConfig } from '@playwright/test';

export default defineConfig({
	testMatch: '*.e2e.ts',
	outputDir: '../../test-results',
	timeout: 60_000,
	// The tests share the port of the demo, as a recorded address has the port in it
	workers: 1,
	forbidOnly: !!process.env.CI,
});
