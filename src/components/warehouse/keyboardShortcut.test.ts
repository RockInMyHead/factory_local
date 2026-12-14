import { describe, expect, it } from 'vitest';
import { isTextInput, shortcutKey } from './keyboardShortcut';

describe('warehouse keyboard shortcuts', () => {
  it.each([
    ['KeyV', 'м', 'v'], ['KeyG', 'п', 'g'], ['KeyE', 'у', 'e'],
    ['KeyS', 'ы', 's'], ['KeyZ', 'я', 'z'], ['KeyP', 'з', 'p'],
    ['KeyB', 'и', 'b'], ['KeyI', 'ш', 'i'], ['KeyO', 'щ', 'o'],
    ['KeyM', 'ь', 'm'], ['KeyD', 'в', 'd'], ['KeyR', 'к', 'r'], ['KeyY', 'н', 'y'],
  ])('uses %s regardless of Russian layout', (code, key, expected) => {
    expect(shortcutKey({ code, key })).toBe(expected);
  });
  it('supports events without a physical code and non-letter keys', () => {
    expect(shortcutKey({ code: '', key: 'G' })).toBe('g');
    expect(shortcutKey({ code: 'Delete', key: 'Delete' })).toBe('delete');
    expect(shortcutKey({ code: 'Escape', key: 'Escape' })).toBe('escape');
  });
  it('protects typing in inputs and nested editable content', () => {
    for (const tag of ['input', 'textarea', 'select']) expect(isTextInput(document.createElement(tag))).toBe(true);
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editor.appendChild(child);
    expect(isTextInput(child)).toBe(true);
    expect(isTextInput(document.createElement('button'))).toBe(false);
    expect(isTextInput(window)).toBe(false);
  });
});
