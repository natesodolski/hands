// Regenerate the real, fictional text PDF used by the emulator and manual tests.
const { PDFDocument, StandardFonts } = require('../../functions/node_modules/pdf-lib');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [
    ['Fictional classroom plan', 'Alex enjoys drawing and building models.'],
    ['Daily routine', 'The school day begins with a morning check-in.'],
    ['Testing arrangements', 'For classroom tests, Alex may use the quiet testing room'],
  ];
  for (const [index, lines] of pages.entries()) {
    const page = pdf.addPage([612, 792]);
    page.drawText('FICTIONAL TEST DATA - Hands local demo', { x: 54, y: 738, size: 12, font });
    lines.forEach((line, row) => page.drawText(line, { x: 54, y: 660 - row * 40, size: 14, font }));
    page.drawText(`PDF page ${index + 1} of 3`, { x: 54, y: 54, size: 12, font });
  }
  fs.writeFileSync(path.join(__dirname, 'alex-classroom-plan.pdf'), await pdf.save());
})();
