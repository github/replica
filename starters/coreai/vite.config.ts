// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { fileURLToPath } from 'node:url';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

import { replicaPreviewRegistration } from './scripts/register-preview-server';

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
