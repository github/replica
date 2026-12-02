// Copyright (c) Microsoft Corporation.
// Licensed under the MIT license.

import type { Theme, ThemeContextValue } from './ThemeContext';

import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { ThemeProvider } from './ThemeProvider';
import { darkTheme, dataVizTokensRaw, lightTheme } from './themes';

afterEach(cleanup);

function themeContext(savedTheme: Theme, theme: Theme): ThemeContextValue {
  return {
    isDarkMode: theme === 'Dark',
    savedTheme,
    setTheme: () => undefined,
    theme,
    themeStyles: theme === 'Dark' ? darkTheme : lightTheme,
    dataVizTokens: dataVizTokensRaw,
    getDataVizColor: () => '#000',
  };
}

let increment = () => {};
function Counter() {
  const [count, setCount] = useState(0);
  increment = () => setCount((value) => value + 1);
  return <span>Count {count}</span>;
}

describe('ThemeProvider', () => {
  it('keeps app state when the system theme turns dark after the first render', () => {
    const { rerender } = render(
      <ThemeProvider themeContext={themeContext('System', 'Light')}>
        <Counter />
      </ThemeProvider>,
    );
    act(() => increment());

    rerender(
      <ThemeProvider themeContext={themeContext('System', 'Dark')}>
        <Counter />
      </ThemeProvider>,
    );

    expect(screen.getByText('Count 1')).toBeDefined();
  });

  it('remounts once when the first client render uses a dark system theme', () => {
    let mounts = 0;
    function MountCounter() {
      useEffect(() => {
        mounts += 1;
      }, []);
      return null;
    }
    const { rerender } = render(
      <ThemeProvider themeContext={themeContext('System', 'Dark')}>
        <MountCounter />
      </ThemeProvider>,
    );
    rerender(
      <ThemeProvider themeContext={themeContext('System', 'Light')}>
        <MountCounter />
      </ThemeProvider>,
    );

    expect(mounts).toBe(2);
  });
});
