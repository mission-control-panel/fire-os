/**
 * Sanitization utilities tests
 */
import { describe, test, expect } from 'vitest';
import { escapeHtml } from './sanitize';

describe('escapeHtml', () => {
  test('escapes ampersand', () => {
    expect(escapeHtml('AT&T')).toBe('AT&amp;T');
  });

  test('escapes less-than', () => {
    expect(escapeHtml('<script>')).toBe('&lt;script&gt;');
  });

  test('escapes greater-than', () => {
    expect(escapeHtml('>foo')).toBe('&gt;foo');
  });

  test('escapes double quote', () => {
    expect(escapeHtml('"quoted"')).toBe('&quot;quoted&quot;');
  });

  test('escapes single quote', () => {
    expect(escapeHtml("it's")).toBe('it&#39;s');
  });

  test('escapes all special characters together', () => {
    expect(escapeHtml('<>&"\'')).toBe('&lt;&gt;&amp;&quot;&#39;');
  });

  test('leaves safe characters unchanged', () => {
    expect(escapeHtml('hello world 123')).toBe('hello world 123');
  });

  test('handles empty string', () => {
    expect(escapeHtml('')).toBe('');
  });

  test('handles string with no special characters', () => {
    expect(escapeHtml('abc123')).toBe('abc123');
  });
});