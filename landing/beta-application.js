(function () {
  var ENDPOINT = 'https://api.flipbase.de/functions/v1/beta-application';
  var isEn = document.documentElement.lang === 'en';
  var TEXTS = {
    error: isEn
      ? 'That did not work. Please try again later.'
      : 'Das hat nicht geklappt. Bitte später erneut versuchen.',
    throttled: isEn
      ? 'Too many attempts. Please try again in an hour.'
      : 'Zu viele Versuche. Bitte in einer Stunde erneut versuchen.',
  };

  function announce(field, kind) {
    if (!field) return;
    field.textContent = '';
    var span = document.createElement('span');
    span.textContent = TEXTS[kind];
    field.append(span);
  }

  var successDialog = document.getElementById('beta-success-dialog');
  var successContent = document.getElementById('beta-success-content');
  var successEmail = document.getElementById('beta-success-email');
  var dialogCloseButton = document.getElementById('beta-success-close');
  var dialogConfirmButton = document.getElementById('beta-success-confirm');
  var pageRegions = Array.prototype.slice.call(
    document.querySelectorAll('body > header, body > main, body > footer'),
  );
  var returnFocusTo = null;

  function closeSuccessDialog() {
    if (!successDialog || successDialog.hidden) return;
    successDialog.hidden = true;
    document.body.classList.remove('beta-dialog-open');
    pageRegions.forEach(function (region) {
      region.inert = false;
    });
    if (returnFocusTo) returnFocusTo.focus();
  }

  function showSuccessDialog(email, submitButton) {
    returnFocusTo = submitButton;
    if (successContent) successContent.hidden = false;
    successDialog.setAttribute('aria-labelledby', 'beta-success-title');
    successDialog.setAttribute('aria-describedby', 'beta-success-description');
    if (successEmail) successEmail.textContent = email;
    successDialog.hidden = false;
    document.body.classList.add('beta-dialog-open');
    pageRegions.forEach(function (region) {
      region.inert = true;
    });
    if (dialogCloseButton) dialogCloseButton.focus();
  }

  if (dialogCloseButton) dialogCloseButton.addEventListener('click', closeSuccessDialog);
  if (dialogConfirmButton) dialogConfirmButton.addEventListener('click', closeSuccessDialog);
  if (successDialog) {
    successDialog.addEventListener('click', function (event) {
      if (event.target === successDialog) closeSuccessDialog();
    });
  }
  document.addEventListener('keydown', function (event) {
    if (!successDialog || successDialog.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSuccessDialog();
      return;
    }
    if (event.key !== 'Tab') return;

    var focusable = [dialogCloseButton, dialogConfirmButton].filter(Boolean);
    var currentIndex = focusable.indexOf(document.activeElement);
    var nextIndex = event.shiftKey ? currentIndex - 1 : currentIndex + 1;
    if (currentIndex === -1 || nextIndex < 0 || nextIndex >= focusable.length) {
      event.preventDefault();
      focusable[event.shiftKey ? focusable.length - 1 : 0].focus();
    }
  });

  var prefix = 'zweit';
  var form = document.getElementById(prefix + '-bewerbung-form');
  var message = document.getElementById(prefix + '-bewerbung-meldung');
  if (!form) return;

  function setSubmitLoading(button, loading) {
    button.disabled = loading;
    if (loading) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
    var idle = button.querySelector('[data-beta-submit-idle]');
    var busy = button.querySelector('[data-beta-submit-loading]');
    if (idle) idle.hidden = loading;
    if (busy) busy.hidden = !loading;
  }

  var initialSubmit = form.querySelector('button[type="submit"]');
  if (initialSubmit) initialSubmit.disabled = false;

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var button = form.querySelector('button[type="submit"]');
    if (!button || button.disabled) return;
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    setSubmitLoading(button, true);
    var submittedEmail = document.getElementById(prefix + '-bewerbung-email').value.trim();

    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, 15000);

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        firstName: document.getElementById(prefix + '-bewerbung-vorname').value,
        lastName: document.getElementById(prefix + '-bewerbung-nachname').value,
        email: submittedEmail,
        consent: document.getElementById(prefix + '-bewerbung-einwilligung').checked,
      }),
    })
      .then(function (response) {
        if (response.ok) {
          return response.json().then(function () {
            if (message) message.textContent = '';
            showSuccessDialog(submittedEmail, button);
            form.reset();
            document.dispatchEvent(new Event('flipbase:beta-application-created'));
          });
        } else {
          announce(message, response.status === 429 ? 'throttled' : 'error');
        }
      })
      .catch(function () {
        announce(message, 'error');
      })
      .finally(function () {
        clearTimeout(timer);
        setSubmitLoading(button, false);
      });
  });
})();
