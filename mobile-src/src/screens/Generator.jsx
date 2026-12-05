import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Field, Spinner } from '../components/ui.jsx';
import { AGENTS } from '../utils.js';
import { loadPdfLibs, pdfErrorMessage } from '../pdfLibs.js';

const MAX_FILES = 10;
const sizeLabel = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// html2canvas cannot read inside an iframe, so the PDF is rendered from a hidden copy on the page.
// The ticket CSS is scoped to that copy so it cannot restyle the app.
function buildOffscreen(html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(parsed.querySelector('style')?.textContent || '');
  const scope = '#ticketOffscreen';
  let css = '';
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule)) continue; // skips @page
    const selectors = rule.selectorText.split(',').map((raw) => {
      const sel = raw.trim();
      if (sel === '*') return `${scope}, ${scope} *`;
      if (sel === 'body') return scope;
      return `${scope} ${sel}`;
    }).join(', ');
    css += `${selectors} { ${rule.style.cssText} }\n`;
  }
  const host = document.createElement('div');
  host.id = 'ticketOffscreen';
  host.style.cssText = 'position:absolute;left:0;top:0;width:794px;background:#fff;z-index:-1;pointer-events:none;';
  host.innerHTML = `<style>${css}</style>${parsed.body.innerHTML}`;
  document.body.appendChild(host);
  return host;
}

async function renderPdf(html) {
  const [{ default: html2canvas }, { jsPDF }] = await loadPdfLibs();
  const host = buildOffscreen(html);
  try {
    const canvas = await html2canvas(host, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const pageW = 210, pageH = 297, mx = 10, my = 12;
    const imgW = pageW - mx * 2;
    const pxPerMm = canvas.width / imgW;
    const sliceH = Math.floor((pageH - my * 2) * pxPerMm);
    for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
      const h = Math.min(sliceH, canvas.height - y);
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = h;
      const ctx = slice.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (page > 0) pdf.addPage();
      pdf.addImage(slice.toDataURL('image/jpeg', 0.98), 'JPEG', mx, my, imgW, h / pxPerMm);
    }
    return pdf;
  } finally {
    host.remove();
  }
}

export default function Generator({ notify }) {
  const fileRef = useRef(null);
  const wrapRef = useRef(null);
  const frameRef = useRef(null);
  const [agency, setAgency] = useState(''); // '' = Faroway Holidays
  const [files, setFiles] = useState([]); // every file chosen so far; each pick adds to the list (the server takes up to 10 per ticket)
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticket, setTicket] = useState(null); // { fileName, html }
  const [box, setBox] = useState({ scale: 1, height: 1123 });

  const fit = () => {
    const doc = frameRef.current?.contentDocument;
    const wrap = wrapRef.current;
    if (!doc?.body || !wrap) return;
    const height = Math.max(doc.documentElement.scrollHeight, 400);
    const scale = Math.min(1, (wrap.clientWidth - 16) / 794);
    setBox({ scale, height });
  };

  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const generate = async () => {
    setError('');
    if (!files.length) return setError('Choose a ticket PDF or photo first.');
    setBusy(true);
    try {
      const r = await api.generateTicket(files, agency);
      setTicket({ fileName: r.fileName, html: r.html });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setPdfBusy(true);
    try {
      const pdf = await renderPdf(ticket.html);
      pdf.save(`${ticket.fileName}.pdf`);
    } catch (err) {
      notify(pdfErrorMessage(err, 'Could not create the PDF.'), 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  const share = async () => {
    setPdfBusy(true);
    try {
      const pdf = await renderPdf(ticket.html);
      const pdfFile = new File([pdf.output('blob')], `${ticket.fileName}.pdf`, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [pdfFile] })) await navigator.share({ files: [pdfFile], title: 'E-ticket' });
      else pdf.save(`${ticket.fileName}.pdf`);
    } catch (err) {
      if (err.name !== 'AbortError') notify(pdfErrorMessage(err, 'Could not share the PDF.'), 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <>
      <h1 className="h1">Faroway e-ticket</h1>
      <p className="sub">Upload any airline ticket and get an e-ticket with no prices, branded for the agency you pick or Faroway Holidays. Nothing is saved.</p>

      <Field label="Agency on ticket">
        <select className="select" value={agency} onChange={(e) => setAgency(e.target.value)}>
          <option value="">Faroway Holidays</option>
          {AGENTS.map((a) => <option key={a}>{a}</option>)}
        </select>
      </Field>

      <div className="card">
        <input ref={fileRef} type="file" multiple accept=".pdf,application/pdf,image/png,image/jpeg,image/webp" hidden
          onChange={(e) => {
            const same = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
            const next = [...files];
            let skipped = 0;
            for (const f of e.target.files) {
              if (next.some((p) => same(p, f))) continue;
              if (next.length >= MAX_FILES) { skipped++; continue; }
              next.push(f);
            }
            e.target.value = ''; // so choosing the same file again later still fires
            setFiles(next);
            setError(skipped ? `Only ${MAX_FILES} files can go into one ticket; ${skipped} not added.` : '');
          }} />
        <button className="btn ghost block" onClick={() => fileRef.current?.click()} disabled={files.length >= MAX_FILES}>
          {files.length ? 'Add more files' : 'Choose PDF or photo'}
        </button>
        {files.length > 0 && (
          <ul className="filelist">
            {files.map((f, i) => (
              <li key={`${f.name}-${f.size}-${f.lastModified}`}>
                <span className="small bold ellipsis grow">{f.name}</span>
                <span className="small muted mono">{sizeLabel(f.size)}</span>
                <button type="button" className="iconbtn" aria-label={`Remove ${f.name}`}
                  onClick={() => { setFiles(files.filter((_, j) => j !== i)); setError(''); }}>×</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <button className="btn block" onClick={generate} disabled={busy}>{busy ? <><Spinner /> Generating...</> : 'Generate ticket'}</button>

      {ticket && (
        <div style={{ marginTop: 16 }}>
          <div className="row" style={{ marginBottom: 8 }}>
            <button className="btn green grow" onClick={download} disabled={pdfBusy}>{pdfBusy ? <Spinner /> : null}Download PDF</button>
            <button className="btn ghost grow" onClick={share} disabled={pdfBusy}>Share</button>
          </div>
          <p className="small muted ellipsis">{ticket.fileName}.pdf</p>
          <p className="small muted">Check the details against the original ticket before sending it to a customer.</p>
          <div className="preview-wrap" ref={wrapRef}>
            <div style={{ width: 794 * box.scale, height: box.height * box.scale, margin: '0 auto' }}>
              <iframe ref={frameRef} title="Ticket preview" srcDoc={ticket.html} onLoad={fit}
                style={{ width: 794, height: box.height, transform: `scale(${box.scale})` }} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
