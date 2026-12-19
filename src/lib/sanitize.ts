/**
 * Sanitization utilities for FIRE OS
 * Centralized HTML escaping to prevent XSS when rendering user-controlled strings
 */

/**
 * Escape HTML special characters to prevent XSS
 * Used when interpolating user-controlled strings into HTML templates
 * @param value - String to escape
 * @returns HTML-escaped string
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character);
}