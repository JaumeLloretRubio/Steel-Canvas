import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        // jsdom: DOMPurify (sanitize.ts) necesita un DOM real
        environment: 'jsdom',
        include: ['src/**/*.test.{ts,tsx}'],
    },
});
