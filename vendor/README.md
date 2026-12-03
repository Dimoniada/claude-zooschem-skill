# vendor

Third-party files that `build.py` puts inside every map page, so a page needs no network. All are unmodified.

| File | What | Version | From | License |
|---|---|---|---|---|
| `d3.min.js` | d3: zoom, transitions, selections | 7.9.0 | cdnjs.cloudflare.com/ajax/libs/d3/7.9.0/d3.min.js | ISC, [`licenses/d3-LICENSE.txt`](licenses/d3-LICENSE.txt) |
| `elk.bundled.js` | ELK, the Eclipse Layout Kernel: lays out every diagram | 0.9.3 | cdn.jsdelivr.net/npm/elkjs@0.9.3/lib/elk.bundled.js | EPL-2.0, [`licenses/elkjs-LICENSE.md`](licenses/elkjs-LICENSE.md) |
| `fonts/*.woff2`, `fonts/fonts.css` | IBM Plex Sans 400/500/600, Sans Condensed 500/600, Mono 400/500/600: Latin, Latin Extended, Cyrillic and Cyrillic Extended | Google Fonts, 2026-11-24 | fonts.googleapis.com | SIL Open Font License 1.1, [`licenses/IBM-Plex-OFL.txt`](licenses/IBM-Plex-OFL.txt) |

SHA-384 of the two libraries, the same values cdnjs and jsDelivr publish:

- `d3.min.js`: `CjloA8y00+1SDAUkjs099PVfnY2KmDC2BZnws9kh8D/lX1s46w6EPhpXdqMfjK6i`
- `elk.bundled.js`: `KO35c6PFq7tFxAEx6FtATwL9vOBOmCzQYr7GM0iTr3oO22s7Jc9OkclOH4AV7jwK`

Check them with `openssl dgst -sha384 -binary <file> | openssl base64 -A`.

To change a version, replace the file and update its row and hash here. To add a font language (Greek, Vietnamese), download its subsets from Google Fonts' CSS for the same families and add their `@font-face` blocks to `fonts/fonts.css` with local file names. Each language adds about 100 KB to every page.
