// The PDF libraries are separate files with a new name on every deploy, and the old files are removed. They are
// fetched right after the app starts, so a page left open across an update can still create PDFs.
export const loadPdfLibs = () => Promise.all([import('html2canvas'), import('jspdf')]);

export const pdfErrorMessage = (err, fallback) => (
  /dynamically imported module|Importing a module script failed|preload/i.test(err?.message || '')
    ? 'The PDF tool did not load, because the app was updated or the connection dropped. Reload the page and generate the ticket again.'
    : err?.message || fallback
);
