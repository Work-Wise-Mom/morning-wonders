# Morning Wonders

A breakfast-table app for curious kids: one fact-checked "wonder" each morning, and a way for families to ask follow-up questions.

- `index.html` is the whole app. It runs in the browser and saves everything on the family's own device.
- `helper/` is a small Cloudflare Worker that answers questions. It looks answers up on a fixed list of trusted sites, shows the sources, runs a kid-safety check on every question and answer, and uses access codes with a set number of questions. The AI key lives only in Cloudflare as a secret, never in this repository.

Made by Work Wise Mom.
