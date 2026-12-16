import type { PdfJsLib } from '../modules/profile/pdf-parser';

/**
 * The browser-only CAS PDF pipeline loads the vendored PDF.js UMD build
 * (`/pdfjs/pdf.min.js`), which installs `pdfjsLib` on the window global.
 * Augmenting `Window` lets the loader access it in a fully-typed way.
 */
declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
  }
}

export {};
