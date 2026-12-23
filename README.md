# axomexam · Institution portal

Static portal for partner institutions. Two sections:

- **Topic-wise question banks** — 166 topics across ADRE 3.0 Grade III and Grade IV,
  one PDF per topic per language (English `topic.pdf`, Assamese `topic-as.pdf`).
- **Full-paper mock tests** — 5 timed sets per exam, plus 5 advanced (harder)
  papers for each exam, with terms, countdown, quit and review.

## Structure

```
institution/                  generated pages (portal + mock-test runner)
data/download/<exam>/<section>/<topic>[-as].pdf
data/institution/manifest.json   topic index the portal renders from
data/exams/<exam>/<section>/<topic>/question-N.json   question-bank source
data/exam-mock-sets/<exam>/set-N.json                 mock-test source
data/exam-mock-sets/<exam>/index.json                 set list + portalSets
tools/build-*.js              generators
```

## Build

```bash
npm install
npm run build          # PDFs, then portal, then mock tests
npm run build:portal   # only the portal (reads the manifest)
npm run build:mock-tests
```

`build:pdfs` needs a Chromium binary. Set `CHROME_PATH`, or install
`/usr/bin/chromium`. Pass `--check` to report drift without writing.

## Plan gate

`institution/config.json` also carries the commercial state of the account:

```json
"plan": { "status": "expired", "expiresOn": "", "supportEmail": "support@axomexam.in" }
```

`institution/auth.js` checks it on every guarded page. When the plan is closed
(`status` of `expired`, `inactive` or `suspended`, or `expiresOn` in the past) a
teacher who signs in sees a single full-screen notice — plan expired, write to
the support address — with one button, Sign out. The library behind it is hidden
and cannot be reached; the notice cannot be dismissed.

To renew, set `status` back to `active` (or move `expiresOn` forward) and reload.
No rebuild is needed: the file is fetched at runtime.

## Notes

- Pages are `noindex` — this is a partner portal, not public content.
- All links are root-absolute (`/institution/`, `/data/download/`), so the repo
  must be served from the domain root.
- `index.json` may list `portalSets` to choose which published sets the
  institution portal shows. Grade III and Grade IV both expose sets 1–5 and
  the five advanced sets 11–15.
