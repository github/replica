// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const localRegistration = new URL('./scripts/register-preview-server.mts', import.meta.url);
const registrationScript =
  !existsSync(localRegistration) && existsSync(new URL('../catalog.tsv', import.meta.url))
    ? new URL('../shared/scripts/register-preview-server.mts', import.meta.url)
    : localRegistration;
const { replicaPreviewRegistration }: { replicaPreviewRegistration(): Plugin } =
  await import(registrationScript.href);

export default defineConfig(({ isPreview }) => ({
  plugins: isPreview ? [] : [replicaPreviewRegistration(), reactRouter()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '~': fileURLToPath(new URL('./app', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
  },
}));
