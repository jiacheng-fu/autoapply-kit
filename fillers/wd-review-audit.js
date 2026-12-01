async (page) => {
  const P = /*@PROFILE*/ null;
  if (!P) return 'template not built - run: node fillers/build.js';
  // READ-ONLY audit of a Workday "Review" step. Prints the sections that matter and flags anything that differs
  // from profile.json (the answer key). Never clicks Submit. Dump and read the WHOLE review before every Submit:
  // a step fixed late (or a Back press) can silently drop work rows or change an answer.
  // Set window.__WD_COOP = true when auditing a co-op application (expects education.coopExpectedGraduationDate).
  const id = P.identity || {}, ct = P.contact || {}, E = P.education || {}, L = P.links || {}, VD = P.voluntaryDisclosures || {}, WA = P.workAuthorization || {}, K = P._kit || {};
  const XP = P.experience || [];
  const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.waitForTimeout(1500);
  const t = await page.evaluate(() => (document.querySelector('main') || document.body).innerText);
  if (!/current step \d+ of \d+\s*Review/.test(t)) return 'NOT ON REVIEW STEP';
  const coop = await page.evaluate(() => !!window.__WD_COOP);
  const flags = [];
  // Completeness: every profile role, not just the current one.
  const roles = (t.match(/Work Experience \d+/g) || []).length;
  if (roles !== XP.length) flags.push('WORK EXPERIENCE ROWS = ' + roles + ' (profile has ' + XP.length + ')');
  for (const x of XP) if (x.title && !t.toLowerCase().includes(String(x.title).toLowerCase())) flags.push('missing role "' + x.title + '"');
  const fullName = id.legalFullName || [id.legalFirstName, id.legalLastName].filter(Boolean).join(' ');
  const resumeNames = [...new Set([K.resumeFile, K.coopResumeFile].filter(Boolean))];
  for (const [vals, why] of [[[fullName], 'legal name'], [[ct.addressLine1], 'address'], [[ct.postalCode], 'postal code'], [[ct.email], 'email'],
    [[E.school, E.schoolAlt, ...(E.schoolOptionNames || [])], 'school'], [[E.gpa], 'GPA'], [resumeNames, 'resume file'], [[L.linkedin], 'LinkedIn (www form)']]) {
    const vs = vals.filter(Boolean).map(String); if (!vs.length) continue;
    if (!vs.some(v => t.toLowerCase().includes(v.toLowerCase()))) flags.push('missing ' + why);
  }
  // Graduation: co-op applications carry the co-op date.
  const gradYm = coop ? E.coopExpectedGraduationDate : E.expectedGraduationDate;
  const ei = t.indexOf('Education');
  if (gradYm && ei >= 0 && !t.slice(ei, ei + 1500).includes(String(gradYm).slice(0, 4))) flags.push('graduation year ' + String(gradYm).slice(0, 4) + ' not seen in the Education block' + (coop ? ' (CO-OP mode)' : ''));
  // Class standing: whatever the registrar's label, forms carry profile education.classStanding.
  if (E.classStanding) for (const m of t.matchAll(/(class standing|year in school|academic (level|standing|year)|class level|current year of study)[^\n]*\n+\s*([^\n]+)/gi)) {
    const ans = m[3].trim(); if (/^(freshman|sophomore|junior|senior|graduate)/i.test(ans) && !new RegExp('^' + esc(E.classStanding), 'i').test(ans)) flags.push('CLASS STANDING reads "' + ans + '" (profile: ' + E.classStanding + ')');
  }
  // Gender: whole-word check of the self-ID section against the profile ("Male" is inside "Female").
  const vi = t.indexOf('Voluntary');
  const sidText = vi < 0 ? '' : t.slice(vi);
  if (/^(male|man)$/i.test(String(VD.gender || '').trim()) && /\b(Female|Woman)\b/.test(sidText)) flags.push('GENDER READS FEMALE/WOMAN (profile: ' + VD.gender + ')');
  if (/^(female|woman)$/i.test(String(VD.gender || '').trim()) && /\b(Male|Man)\b/.test(sidText)) flags.push('GENDER READS MALE/MAN (profile: ' + VD.gender + ')');
  if (VD.everServedInMilitary === false && /veteran, but not a protected veteran/i.test(sidText)) flags.push('VETERAN claims military service (profile: never served)');
  const needsSpons = !!(WA.requiresSponsorshipNow || WA.requiresSponsorshipFuture);
  if (!needsSpons && /sponsorship[^\n]*\n+\s*Yes/i.test(t)) flags.push('SPONSORSHIP = YES (profile: no sponsorship needed)');
  if (needsSpons && /sponsorship[^\n]*\n+\s*No\b/i.test(t)) flags.push('SPONSORSHIP = NO (profile: sponsorship needed)');
  const qi = t.lastIndexOf('Application Questions');
  const qa = qi < 0 ? '(no Application Questions section)' : t.slice(qi, t.indexOf('Voluntary', qi) > qi ? t.indexOf('Voluntary', qi) : undefined).replace(/\n+/g, ' | ');
  const si = t.indexOf('Voluntary Self-Identification');
  const sid = si < 0 ? '(no self-id section)' : t.slice(si, t.indexOf('Back\nSubmit', si) > si ? t.indexOf('Back\nSubmit', si) : undefined).replace(/\n+/g, ' | ');
  const size = resumeNames.map(n => (t.match(new RegExp(esc(n) + '\\n([\\d.]+ [KM]B)')) || [])[1]).find(Boolean);
  return [flags.length ? 'FLAGS: ' + flags.join('; ') : 'FLAGS: none', 'roles=' + roles + ' resume=' + (size || '?') + (coop ? ' CO-OP' : ''), qa, sid].join('\n');
}
