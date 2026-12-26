// Opening the link confirms. The step through a form keeps programs that merely
// fetch links in emails from confirming on the customer's behalf.
document.querySelector('form[data-auto]').submit();
