async (page) => {
  const P = /*@PROFILE*/ null;
  // Bulk live-vet of queue rows. Set window.__VET = [url, ...] first. For each url: follow
  // aggregator redirects (go.vansh.nyc, dreamworkhq, simplify, jobright), and for Workday read the CXS JSON; return title, location,
  // posted, canApply and the JD lines that decide eligibility (term, graduation window, degree level, citizenship).
  // Read-only: never opens an apply form. Verify the COUNTRY and the TERM from these lines before filling anything -
  // aggregators strip both from titles, and a missing location is UNVERIFIED, not US.
  const urls = await page.evaluate(() => window.__VET || []);
  const KEY = /graduat|conferral|degree|bachelor|master|ph\.?d|summer|spring|fall|winter|co-?op|\b20[2-3]\d\b|citizen|clearance|green card|permanent resident|sponsor|hour|\$\d|weeks|start date|enrolled|junior|senior|sophomore|freshman|year of|class of/i;
  const out = [];
  for (const u0 of urls) {
    let u = u0;
    try {
      for (let hop = 0; hop < 4 && /go\.vansh\.nyc|dreamworkhq\.com|simplify\.jobs\/p|jobright/.test(u); hop++) {
        const r = await page.request.get(u, { maxRedirects: 0, timeout: 20000 });
        const loc = r.headers()['location'];
        if (loc) { u = new URL(loc, u).href; continue; }
        if (/dreamworkhq/.test(u)) {
          const html = await r.text();
          const m = html.match(/https?:\/\/[^"'\s<>]*(myworkdayjobs\.com|greenhouse\.io|lever\.co|ashbyhq\.com|icims\.com|oraclecloud\.com|smartrecruiters\.com|successfactors|eightfold|jobvite)[^"'\s<>]*/);
          if (m) { u = m[0].replace(/&amp;/g, '&'); continue; }
        }
        break;
      }
      const wd = u.match(/^https:\/\/([^/]+\.myworkdayjobs\.com)\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)\/job\/(.+?)(?:\/apply.*)?(?:[?#].*)?$/);
      if (wd) {
        const tenant = wd[1].split('.')[0];
        const api = `https://${wd[1]}/wday/cxs/${tenant}/${wd[2]}/job/${wd[3]}`;
        const r = await page.request.get(api, { headers: { Accept: 'application/json' }, timeout: 30000 });
        if (!r.ok()) { out.push(`## ${u0}\n   -> ${u}\n   CXS HTTP ${r.status()}`); continue; }
        const ji = (await r.json()).jobPostingInfo || {};
        const text = (ji.jobDescription || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|h\d|div)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
        const lines = text.split('\n').map(s => s.trim()).filter(s => s && KEY.test(s)).map(s => s.slice(0, 220));
        out.push(`## ${ji.title} | ${ji.location}${(ji.additionalLocations || []).length ? ' +' + ji.additionalLocations.join('; ') : ''} | ${ji.postedOn} | canApply=${ji.canApply} | ${ji.timeType}\n   ${u}\n   ` + lines.slice(0, 14).join('\n   '));
      } else {
        out.push(`## NON-WORKDAY ${u0}\n   -> ${u}`);
      }
    } catch (e) { out.push(`## ${u0}\n   ERR ${String(e).slice(0, 160)}`); }
  }
  return out.join('\n');
}
