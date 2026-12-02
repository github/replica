// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import Build from './build/route';
import Discover from './discover/route';
import Operate from './operate/route';

afterEach(cleanup);

describe('section routes', () => {
  it.each([
    ['/build/', Build, '/build/agents'],
    ['/BUILD', Build, '/build/agents'],
    ['/discover/', Discover, '/discover/tools'],
    ['/operate//', Operate, '/operate/dashboard'],
  ])('redirects %s to its default page', async (path, Section, destination) => {
    const section = path.split('/')[1].toLowerCase();
    const router = createMemoryRouter(
      [
        { path: `/${section}/*`, Component: Section, caseSensitive: false },
        { path: destination, element: <span>Default page</span> },
      ],
      { initialEntries: [path] },
    );
    render(<RouterProvider router={router} />);

    expect(await screen.findByText('Default page')).toBeDefined();
    expect(router.state.location.pathname).toBe(destination);
  });
});
