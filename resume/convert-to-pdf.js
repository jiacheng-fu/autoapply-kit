/* Build the canonical resume PDF(s) from HTML.
 *
 *   node resume/convert-to-pdf.js
 *
 * Builds profile.json > documents.resumeHtml -> documents.resume (paths relative
 * to the repo root). Before setup, or when that HTML does not exist yet, it
 * builds resume/example-resume.html -> resume/example-resume.pdf so you can see
 * the format.
 *
 * Optional second variant: profile.json > documents.resumeVariants =
 *   [{ "html": "resume/My_Resume_Fair.html", "pdf": "resume/My_Resume_Fair.pdf" }]
 * Every variant is built on every run on purpose: building only the online resume
 * is how a career-fair copy once went silently stale. Any fact changed in one
 * HTML source must be changed in the others, and all rebuilt.
 *
 * Needs puppeteer: npm install puppeteer (in the repo root).
 */
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const candidate = require(path.join(ROOT, 'autoapply', 'candidate.js'));

const abs = p => (path.isAbsolute(p) ? p : path.join(ROOT, p));

function builds() {
  const docs = (candidate.profile && candidate.profile.documents) || {};
  const list = [];
  if (docs.resumeHtml && fs.existsSync(abs(docs.resumeHtml))) {
    const pdf = docs.resume || docs.resumeHtml.replace(/\.html?$/i, '.pdf');
    list.push({ html: abs(docs.resumeHtml), pdf: abs(pdf) });            // online / applications
  } else {
    if (docs.resumeHtml && !candidate.isExample) console.error(`profile.json > documents.resumeHtml (${docs.resumeHtml}) not found - building the example instead.`);
    list.push({ html: path.join(__dirname, 'example-resume.html'), pdf: path.join(__dirname, 'example-resume.pdf') });
  }
  for (const v of Array.isArray(docs.resumeVariants) ? docs.resumeVariants : []) {
    if (v && v.html && v.pdf) list.push({ html: abs(v.html), pdf: abs(v.pdf) });  // e.g. an in-person career-fair copy
  }
  return list;
}

(async () => {
  let puppeteer;
  try { puppeteer = require('puppeteer'); }
  catch { console.error('convert-to-pdf.js needs puppeteer: run "npm install puppeteer" in the repo root.'); process.exit(3); }
  const browser = await puppeteer.launch();

  for (const { html, pdf } of builds()) {
    const page = await browser.newPage();
    await page.goto('file://' + html.replace(/\\/g, '/'), { waitUntil: 'networkidle0' });

    await page.pdf({
      path: pdf,
      format: 'Letter',
      printBackground: true,
      margin: {
        top: '0.4in',
        right: '0.55in',
        bottom: '0.35in',
        left: '0.55in'
      }
    });

    await page.close();
    console.log(`PDF created: ${path.relative(ROOT, pdf)}`);
  }

  await browser.close();
})();
