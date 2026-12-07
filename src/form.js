/* Tegner tolldokumentet (commercial invoice) som A4-PDF med jsPDF.
   Layouten følger Tolldokument_2026-12-03.pdf. Mål i mm. */
(function (root) {
  function num(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function lineAmount(l) {
    const q = num(l.qty), p = num(l.price);
    return q === null || p === null ? null : Math.round(q * p * 100) / 100;
  }
  function docTotal(d) {
    const ls = (d.lines || []).filter(l => String(l.qty || '').trim() || String(l.desc || '').trim());
    if (!ls.length) return null;
    let t = 0;
    for (const l of ls) { const a = lineAmount(l); if (a === null) return null; t += a; }
    return Math.round(t * 100) / 100;
  }

  function drawDoc(pdf, d) {
    const L = 4.7, R = 203;
    pdf.setDrawColor(0); pdf.setTextColor(0);
    const font = (size, bold) => { pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); };
    const box = (x1, y1, x2, y2, w) => { pdf.setLineWidth(w || 0.35); pdf.rect(x1, y1, x2 - x1, y2 - y1); };
    const vline = (x, y1, y2, w) => { pdf.setLineWidth(w || 0.35); pdf.line(x, y1, x, y2); };
    const hline = (x1, x2, y, w) => { pdf.setLineWidth(w || 0.35); pdf.line(x1, y, x2, y); };
    const txt = (s, x, y, o) => { if (s !== '' && s !== null && s !== undefined) pdf.text(String(s), x, y, o || {}); };
    const fit = (s, w) => { s = String(s || ''); while (s.length > 1 && pdf.getTextWidth(s) > w) s = s.slice(0, -1); return s; };

    font(9); txt('Side 1 av 1', 181, 11);

    // Invoice / Shipping no.
    box(L, 8.7, 75.5, 20.3, 0.5); vline(40.6, 8.7, 20.3, 0.5);
    font(10, true); txt('Invoice', 22.6, 15.8, { align: 'center' });
    txt('Shipping no. ' + (d.shippingNo || ''), 42.3, 15.8);

    // Adressefelt
    const aT = 23.2, aB = 73.7, aRow = 66.4, c1 = 71.1, c2 = 137.5;
    box(L, aT, R, aB); vline(c1, aT, aB); vline(c2, aT, aB); hline(L, R, aRow);
    const cols = [[L, d.sender, 'Sent by / Avsender'], [c1, d.invoiceTo, 'Invoice to / Fakturamottaker'], [c2, d.consignee, 'Consignee / Varemottaker']];
    for (const [x, body, label] of cols) {
      font(5.2, true); txt(label, x + 1, aT + 2.6);
      font(9.5); const lines = String(body || '').split('\n').slice(0, 8);
      lines.forEach((ln, i) => txt(fit(ln, c1 - L - 2), x + 1, aT + 6.4 + i * 4.45));
    }
    font(5.2); txt('Terms of delivery', L + 1, aRow + 2.4); txt('Tollkredittnr.', c1 + 1, aRow + 2.4); txt('EORI no.', c2 + 1, aRow + 2.4);
    font(6.2); txt(d.terms, L + 1, aRow + 5.6);
    font(9.5); txt(d.tollkreditt, c1 + 15.5, aRow + 5); txt(d.eori, c2 + 11.5, aRow + 5);

    // Kolli, vekt, dato
    const kT = 76.6, kB = 84.2, km = (kT + kB) / 2;
    box(L, kT, 44.6, kB); vline(24.7, kT, kB);
    font(6.2); txt('Number of', 14.7, km - 0.6, { align: 'center' }); txt('parcels/items', 14.7, km + 1.9, { align: 'center' });
    font(9.5); txt(d.parcels, 34.6, km + 1.2, { align: 'center' });
    box(57.3, kT, 94.4, kB); vline(75.5, kT, kB);
    font(6.2); txt('Total gross', 66.4, km - 0.6, { align: 'center' }); txt('weight', 66.4, km + 1.9, { align: 'center' });
    font(9.5); txt(d.grossWeight, 77.5, km + 1.2);
    box(156.4, kT, 204, kB, 0.5); vline(175.6, kT, kB, 0.5);
    font(8.5, true); txt('DATE', 166, km + 1.1, { align: 'center' });
    font(9.5); txt(d.date, 177.5, km + 1.2);

    // Varelinjer
    const tT = 86.7, hB = 97.3, rh = 4.0, X = [L, 24.3, 94, 119.8, 151, 177.5, R];
    const lines = (d.lines || []).filter(l => String(l.qty || '').trim() || String(l.desc || '').trim()).slice(0, 30);
    const tB = hB + Math.max(lines.length, 1) * rh;
    box(L, tT, R, tB); hline(L, R, hB); X.slice(1, -1).forEach(x => vline(x, tT, tB));
    const hm = (tT + hB) / 2;
    font(8, true); txt('Quantity', 14.5, hm - 0.5, { align: 'center' }); txt('pieces', 14.5, hm + 2.8, { align: 'center' });
    font(10.5, true); txt('Full description of goods', 59.2, hm + 1.4, { align: 'center' });
    font(6.2, true); txt('Customes', 106.9, hm - 0.4, { align: 'center' }); txt('commodity code no.', 106.9, hm + 2.2, { align: 'center' });
    font(7.6, true); txt('Country of origin', 135.4, hm + 1.2, { align: 'center' });
    font(7, true); txt('Unit price SEK', 164.2, hm - 0.4, { align: 'center' }); txt('Excl. VAT', 164.2, hm + 2.6, { align: 'center' });
    txt('Amount SEK', 190.2, hm - 0.4, { align: 'center' }); txt('Excl. VAT', 190.2, hm + 2.6, { align: 'center' });
    font(9);
    lines.forEach((l, i) => {
      const y = hB + i * rh + 3.05;
      if (i > 0) hline(L, R, hB + i * rh, 0.2);
      txt(l.qty, X[1] - 0.8, y, { align: 'right' });
      txt(fit(l.desc, X[2] - X[1] - 1.5), X[1] + 0.6, y);
      txt(l.hs, X[2] + 0.6, y);
      txt(l.origin, X[3] + 0.6, y);
      const p = num(l.price), a = lineAmount(l);
      txt(p === null ? '' : p.toFixed(2), X[5] - 0.8, y, { align: 'right' });
      txt(a === null ? '' : a.toFixed(2), X[6] - 0.8, y, { align: 'right' });
    });

    // Totalsum
    hline(0, 210, 224.3, 0.2);
    box(149.5, 228.3, 202.5, 232.6, 0.5); vline(177.8, 228.3, 232.6, 0.5);
    font(8.5, true); txt('Total value SEK', 150.6, 231.6);
    const t = docTotal(d); txt(t === null ? '' : t.toFixed(2) + ' kr', 179, 231.6);

    // Avkrysningsfelt
    const gT = 236.3, gB = 252.2, gr = (gB - gT) / 3, gx = [4.7, 29, 54.4, 76.2, 105.6, 134.6, 168.7, 185.8, 203.2];
    pdf.setLineWidth(0.3); pdf.rect(gx[0], gT, gx[8] - gx[0], gB - gT);
    for (let i = 1; i < 8; i++) if (i !== 7) vline(gx[i], gT, gB, 0.3); else vline(gx[i], gT, gT + gr, 0.3);
    for (let r = 1; r < 3; r++) hline(gx[0], gx[7], gT + r * gr, 0.3);
    font(5.6);
    [['Gift', 'For repair', 'For repair garantee'], ['Return after loan', 'Return after repair', 'Return for credit'], ['Exhibition/show', 'Preparation', 'Sample']]
      .forEach((col, ci) => col.forEach((s, r) => txt(s, gx[1 + ci * 2] + 0.6, gT + r * gr + 3.4)));
    txt('Other: Postal', gx[7] + 0.6, gT + 2.2); txt('labels', gx[7] + 0.6, gT + 4.4);

    // Eksportørerklæring
    box(4.7, 254.8, 203.9, 270.4, 0.3);
    font(5.2, true); txt('The exporter of the products covered by this document (Aut.no.) declares that, except where otherwise clearly indicated, these products', 5.4, 259);

    box(4.7, 274, 87.8, 279.5, 0.5);
    font(8.5, true); txt('Declaration of origin', 5.6, 277.9);

    const bx = [4.7, 54.8, 105.2, 154.6, 203.2];
    box(bx[0], 282, bx[4], 292.2, 0.3); hline(bx[0], bx[4], 287.1, 0.3);
    bx.slice(1, -1).forEach(x => vline(x, 282, 292.2, 0.3));
    font(6.2); ['PLACE', 'DATE', 'SIGNATURE', 'NAME IN CAPITAL LETTERS'].forEach((s, i) => txt(s, bx[i] + 0.8, 285.5));
  }

  function buildCustomsPdf(jsPDFCtor, docs) {
    const pdf = new jsPDFCtor({ unit: 'mm', format: 'a4' });
    docs.forEach((d, i) => { if (i) pdf.addPage(); drawDoc(pdf, d); });
    return pdf;
  }

  root.CustomsForm = { buildCustomsPdf, lineAmount, docTotal, num };
})(typeof window !== 'undefined' ? window : globalThis);
