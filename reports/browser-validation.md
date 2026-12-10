# Browser verification

Release verification runs through Playwright and axe-core. The initial prototype's separate design gate could not start Chrome; the release suite launches an isolated browser and runs in CI.

The offline HTML loaded three synthetic records, two seeded findings and a decoded OCT image. At 320, 390, 768, 1024 and 1440 CSS pixels, the measured document width fit within the viewport. The desktop and phone layouts were inspected visually.

The release passed six Chromium tests. They cover OCT review and keyboard focus restoration, exact field-path inspection, OperationOutcome download, invalid Bundle import, cross-chart image quarantine, clearing imports, matching and mismatched standards reports, a mobile viewport and axe WCAG-tagged checks, opening the built artifact from a file URL, and switching among public demo fixtures with file imports disabled. The automated accessibility check returned zero violations on the tested mobile screen.

The local server check verified HTML, JavaScript and fixture responses, the loopback binding, MIME types and the content security policy. Release packaging verifies that rebuilding the archive reproduces the delivered offline HTML.
