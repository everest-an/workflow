import { describe, it, expect, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import App from '../App';

describe('Theme (dark-only UI)', () => {
  beforeEach(() => {
    localStorage.clear();
    // Mark setup as done
    localStorage.setItem('awareness-claw-setup-done', 'true');
    document.documentElement.className = '';
  });

  it('applies dark theme by default', async () => {
    localStorage.setItem('awareness-claw-config', JSON.stringify({ language: 'en', theme: 'dark' }));
    await act(async () => { render(<App />); });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });

  it('stays dark even when a legacy light theme is stored', async () => {
    localStorage.setItem('awareness-claw-config', JSON.stringify({ language: 'en', theme: 'light' }));
    await act(async () => { render(<App />); });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });

  it('stays dark when the system prefers light', async () => {
    localStorage.setItem('awareness-claw-config', JSON.stringify({ language: 'en', theme: 'system' }));
    await act(async () => { render(<App />); });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });
});
