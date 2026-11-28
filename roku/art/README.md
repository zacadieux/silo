# Channel poster source

`poster.html` is the source for `images/icon_focus_fhd.png` (540x405) and
`images/icon_focus_hd.png` (290x218). To re-render with Playwright:

    node render.js "$PWD/poster.html" ../images/icon_focus_fhd.png

then scale that down to 290x218 for the HD poster.
