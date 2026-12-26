// Solves the task from src/captcha.ts in the background. If the customer is
// faster, sending waits for it.
const encoder = new TextEncoder();

async function solve(challenge, difficulty) {
  const batch = 500;
  for (let start = 0; ; start += batch) {
    const hashes = await Promise.all(
      Array.from({ length: batch }, (_, i) =>
        crypto.subtle.digest('SHA-256', encoder.encode(`${challenge}:${start + i}`)),
      ),
    );
    const hit = hashes.findIndex((hash) => Math.clz32(new DataView(hash).getUint32(0)) >= difficulty);
    if (hit >= 0) return `${challenge}:${start + hit}`;
  }
}

for (const field of document.querySelectorAll('input[data-challenge]')) {
  const solved = solve(field.dataset.challenge, Number(field.dataset.difficulty)).then((solution) => {
    field.value = solution;
  });
  field.form.addEventListener('submit', async (event) => {
    if (field.value) return;
    event.preventDefault();
    const button = field.form.querySelector('button');
    button.disabled = true;
    await solved;
    field.form.submit();
  });
}
