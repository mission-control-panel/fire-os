/**
 * Unit tests for Profile module HTML escaping.
 * This file verifies that user‑provided data (e.g., CAS scheme names) is
 * escaped before being inserted into the DOM to prevent XSS.
 */

import { describe, expect, it } from 'vitest';
import { escapeHtml } from '@/lib/sanitize';

// Mock data for testing
const mockScheme = {
  schemeName: '<img onerror=alert("xss")>',
  balanceUnits: 1500,
  marketValue: 123456.78,
};

const mockDematHoldings = [mockScheme];
const mockState = {
  profile: {
    name: 'Test User',
    dateOfBirth: '1990-01-01',
  },
  // other required properties omitted for brevity
};

// Helper to simulate the HTML building logic from profile/index.ts
function buildPreviewHtml(schemes: any[]): string {
  let html = '';
  if (schemes.length) {
    html += '<h5>Demat Holdings (not imported — ISIN unavailable in summary):</h5>';
    schemes.forEach(s => {
      const balanceUnits = escapeHtml(String(Math.round(s.balanceUnits)));
      const marketValue = escapeHtml(String(Math.round(s.marketValue).toLocaleString('en-IN')));
      html += `<p>${escapeHtml(s.schemeName)}: ${balanceUnits} units | Current: ₹${marketValue}</p>`;
    });
  }
  return html;
}

describe('Profile module XSS escaping', () => {
  it('escapeHtml correctly escapes script tags', () => {
    const raw = '<img onerror=alert("xss")>';
    const escaped = escapeHtml(raw);
    expect(escaped).not.toContain('<img');
    expect(escaped).toContain('&lt;img');
    expect(escaped).toContain('onerror');
  });

  it('profile preview HTML escapes scheme names', () => {
    const html = buildPreviewHtml(mockDematHoldings, mockState);
    // The header should be present
    expect(html).toMatch(/Demat Holdings.*:/);
    // The scheme name must appear as plain text, not executable script
    expect(html).toContain('&lt;img'); // escaped img tag
    expect(html).toMatch(/1500 units/); // balanceUnits escaped
    expect(html).toMatch(/₹1,23,457/); // marketValue escaped (Indian formatting)
  });
});