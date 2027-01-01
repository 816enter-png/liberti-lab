// Project request form. Opens from the "Form" button (or any #request link)
// and sends straight to hello@liberti-lab.com through Web3Forms, the same
// service as the signage page. The <form> also has a plain HTML action, so
// agents and no-JS browsers can submit it with a normal POST.
(function () {
  // Google Apps Script web app that emails a countersigned NDA PDF from
  // hello@liberti-lab.com (business/liberti-nda-autosend). Empty = switched off.
  var NDA_ENDPOINT = 'https://script.google.com/macros/s/AKfycbzwBH0X8tBKB8LLcB1iZTnlqwWgQnqPnDX_bNpciR2sim1Cpg60ARLMwUcJHswcbgH8rA/exec';
  var btn = document.getElementById('formBtn');
  var panel = document.getElementById('requestForm');
  if (!btn || !panel) return;
  var note = panel.querySelector('.rf-note');
  var submit = panel.querySelector('button[type="submit"]');

  function setOpen(open, scroll) {
    if (open) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
    btn.setAttribute('aria-expanded', String(open));
    if (open && scroll) document.getElementById('contact').scrollIntoView({ behavior: 'smooth' });
  }
  btn.addEventListener('click', function (e) {
    e.preventDefault();
    var open = panel.hasAttribute('hidden');
    setOpen(open, false);
    if (open) panel.querySelector('input[name="name"]').focus({ preventScroll: true });
  });
  document.querySelectorAll('a[href="#request"]').forEach(function (a) {
    if (a === btn) return;
    a.addEventListener('click', function (e) { e.preventDefault(); setOpen(true, true); });
  });
  if (location.hash === '#request') setOpen(true, true);

  // "Open form in email" opens a Gmail compose window with the form filled in, so
  // visitors can paste screenshots and attach files (the free form can't take images).
  // "Copy form to email" copies the same text for any other mail app.
  var TO = 'hello@liberti-lab.com';
  function draft() {
    var d = new FormData(panel);
    var g = function (n) { return (d.get(n) || '').toString().trim(); };
    var nda = g('nda')
      ? 'NDA: I agree to the mutual NDA (liberti-lab.com/nda) to protect project confidentiality. Agreed on the LAB request form, ' + stamp() + '.'
      : '';
    var body = [
      'Name: ' + g('name'),
      'Email: ' + g('email'),
      'Company: ' + g('company'),
      'Project type: ' + g('type'),
      'Approximate size: ' + g('size'),
      'Quantity: ' + g('qty'),
      'Material: ' + g('material'),
      'Files link: ' + g('link'),
      '',
      'Project details:',
      g('details'),
      '',
      nda,
      '',
      'Paste images or attach files below:',
      ''
    ].join('\n');
    var subject = 'Project request' + (g('type') ? ': ' + g('type') : '') + (g('name') ? ' (' + g('name') + ')' : '');
    return { subject: subject, body: body };
  }
  var mail = panel.querySelector('a.rf-mail');
  // Both email routes need the NDA box checked first, same as Send request,
  // so every email carries the visitor's agreement line.
  function ndaOk() {
    var box = panel.querySelector('input[name="nda"]');
    if (box && box.checked) return true;
    say('Check the mutual NDA box first, so your email includes your agreement.', true);
    if (box) box.focus();
    return false;
  }
  if (mail) mail.addEventListener('click', function (e) {
    if (!ndaOk()) { e.preventDefault(); return; }
    var m = draft();
    mail.href = 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(TO) +
      '&su=' + encodeURIComponent(m.subject) + '&body=' + encodeURIComponent(m.body);
  });
  var copy = panel.querySelector('.rf-copy');
  if (copy) copy.addEventListener('click', function () {
    if (!ndaOk()) return;
    var m = draft();
    var text = 'To: ' + TO + '\nSubject: ' + m.subject + '\n\n' + m.body;
    var done = function () { say('Form copied. Paste it into a new email to ' + TO + ', add your images, and send.'); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { say('Copy didn\'t work. Email ' + TO + ' directly instead.', true); }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  });

  // Human-readable Eastern time for the NDA agreement line, e.g. "December 29, 2026 at 1:57 PM ET".
  function stamp() {
    try {
      return new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'long', timeStyle: 'short' }) + ' ET';
    } catch (e) { return new Date().toISOString(); }
  }

  function say(msg, isError) { note.textContent = msg; note.style.color = isError ? '#ff6b6b' : ''; }

  panel.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!panel.reportValidity()) return;
    var data = new FormData(panel);
    if (data.get('botcheck')) return;
    var v = function (n) { return (data.get(n) || '').toString().trim(); };
    var payload = {
      access_key: v('access_key'),
      subject: 'Project request: ' + v('type') + ' (' + v('name') + ')',
      from_name: 'LAB project form',
      replyto: v('email'),
      name: v('name'),
      email: v('email'),
      company: v('company'),
      project_type: v('type'),
      size: v('size'),
      quantity: v('qty'),
      material: v('material'),
      files_link: v('link'),
      details: v('details'),
      nda: v('nda') ? v('nda') + ' on ' + stamp() : 'not agreed',
      page: location.origin + location.pathname,
      botcheck: false
    };
    submit.disabled = true;
    say('Sending…');
    fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, json: j }; }); })
    .then(function (res) {
      if (res.ok && res.json && res.json.success) {
        var sentNda = false;
        if (NDA_ENDPOINT && payload.nda !== 'not agreed') {
          sentNda = true;
          // text/plain + no-cors avoids a CORS preflight; the script replies to nobody.
          fetch(NDA_ENDPOINT, {
            method: 'POST', mode: 'no-cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              name: payload.name, email: payload.email, company: payload.company,
              project_type: payload.project_type, details: payload.details,
              page: payload.page, nda: true, botcheck: ''
            })
          }).catch(function () {});
        }
        panel.reset();
        say('Thanks. Your request is in, and we\'ll be in touch at the email you gave.' +
          (sentNda ? ' Your countersigned mutual NDA is on its way to your inbox.' : ''));
      } else { throw new Error('send failed'); }
    })
    .catch(function () {
      say('That didn\'t go through. Email hello@liberti-lab.com instead and we\'ll pick it up from there.', true);
    })
    .then(function () { submit.disabled = false; });
  });
})();
