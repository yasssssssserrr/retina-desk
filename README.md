# Retina Desk

[![Build and deploy](https://github.com/yasssssssserrr/retina-desk/actions/workflows/ci.yml/badge.svg)](https://github.com/yasssssssserrr/retina-desk/actions/workflows/ci.yml)

Retina Desk is a medical informatics portfolio project for reviewing ophthalmology records in **FHIR R4**. It connects visits, eye measurements, OCT scans and fundus photographs in a patient timeline. When a check flags a problem, the reviewer can jump to the exact field and export the finding as an `OperationOutcome`.

**[Open the live demo](https://yasssssssserrr.github.io/retina-desk/)** · [Download the offline edition](https://github.com/yasssssssserrr/retina-desk/releases/tag/v1.1.0) · [One-minute walkthrough](WALKTHROUGH.md) · [Architecture](ARCHITECTURE.md)

![Retina Desk displaying a synthetic patient roster, a visit timeline, an OCT scan and FHIR validation findings](docs/screenshots/workspace.png)

## Explore the synthetic records

The public demo opens with a roster of three selectable records from the NIH/NEI–MITRE FHIR research workshop. No account is needed. The hosted build uses the included fixtures only. Use the local build to review a file of your own.

| Synthetic patient | Visits | Linked images | Try this |
| --- | ---: | --- | --- |
| **Isa Wilkinson** | 4 | 4 OCT scans, 4 fundus photographs | Inspect the seeded missing encounter reference or missing pressure unit. Choose **Restore unseeded demo** to see the bundled HL7 report. |
| **Clara Olivera** | 4 | 3 OCT scans, 4 fundus photographs | Switch between the two imaging modalities and follow an attachment to its source study. |
| **Marybelle Lubowitz** | 4 | 4 fundus photographs | Compare photographs across visits and use the timeline filters to narrow the chart. |

[Fixture provenance and attribution](fixtures/NOTICE.md) · [Fixture index](fixtures/index.json)

## From finding to FHIR field

![Validation inspector showing the unresolved Encounter reference, its exact Bundle path and the source Observation JSON](docs/screenshots/finding-inspector.png)

The reviewer can switch between patients, search or filter a chart, and open the resource behind an event or image. Patient identity checks hold an image for review when its study, visit, or attachment points to conflicting or unverified patient context.

## Run locally

Download the standalone HTML from the [release](https://github.com/yasssssssserrr/retina-desk/releases/tag/v1.1.0) or build it with `npm run build`. Open `Retina-Desk.html` in a current desktop browser. It includes the three synthetic bundles and runs offline.

For source development, use Node.js 22 or later. Run these commands from the extracted project directory. The server listens on the local loopback interface.

```sh
npm start
npm test
npm run evaluate
npm run build
```

Open `http://127.0.0.1:4173/` for the development server. Run the other commands from another terminal. The local app, unit tests, evaluation and offline build use the runtime and standard library only. `npm run build:demo` writes the synthetic-only Pages build to `dist/demo/index.html`.

For the browser and accessibility checks, install the locked dev dependencies and their Chromium build. With locally installed Chrome, supply its executable via `RETINA_BROWSER_EXECUTABLE`.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run test:e2e
```

## Review workflow

1. Select **Isa Wilkinson**. The first run opens a seeded copy of the synthetic record. The newest eye examination has a linked OCT scan, a fundus photograph and eye measurements.
2. Expand an encounter or filter by resource type. Search by measurement name, date or FHIR resource ID. Select a row to inspect the FHIR resource.
3. Use the image arrows to move between linked attachments, **Enlarge** to review one, and **View study** to inspect the source `ImagingStudy`.
4. Open either finding in **Bundle validation**. The inspector shows the FHIR resource, exact field path, current value and a JSON preview. The seeded findings are a missing encounter reference and an eye-pressure quantity missing its unit.
5. Select **Restore unseeded demo** to restore the original curated record. **Seed demo errors** reproduces the faults without altering its source. Use **Export findings** to save an R4 `OperationOutcome`.
6. In the local build, use **Import bundle** with a FHIR R4 JSON file up to 30 MiB. Multi-patient Bundles appear as individual roster entries. The timeline is patient-specific and validation covers the whole selected Bundle. Use **Clear imports** to clear imported records and their reports from memory.

Imported content is kept in browser memory. Reloading resets the workspace. The renderer displays resource text as plain text, accepts supported embedded raster attachments and can resolve local `Binary` resources. External attachment URLs and DICOM objects are represented by their available metadata. The preview does not fetch DICOM/PACS objects or remote attachments. Browser sharing and audit export occur through explicit user actions.

## Validation and evaluation

| Check area | Implemented behavior |
| --- | --- |
| Bundle entry structure | Recognizes R4 Bundle types, validates entry shape, selected required fields, resource IDs, and version-independent `fullUrl` values. Identifies repeated fullUrl/version pairs outside history bundles. |
| Reference resolution | Checks contained IDs, exact URL/URNs, relative resource identities and explicit version references. Relative references from RESTful source URLs are resolved in the same server namespace. Multiple matching versions are surfaced as ambiguous. |
| Open and self-contained bundles | Unmatched absolute HTTP URLs can refer to an external server. Unmatched relative references are warnings by default and errors with **Self-contained bundle** enabled. Unmatched local URNs and contained references are errors. |
| Patient, encounter and imaging links | Uses the full resource identity to distinguish matching IDs on different FHIR servers. Cross-patient study or encounter links are flagged. An image is withheld when the associated patient context cannot be verified. Explicit `Binary.securityContext` participates in that check. |
| Dates | Checks selected date/dateTime fields for calendar validity and looks for reversed dates in known period fields. |
| Eye measurements | Flags intraocular pressure quantities without a unit or code. This is a local data-quality rule. |
| Embedded images | Tests the declared raster format against the file signature, checks declared byte count, and flags absent data and URLs. Browser decoders handle the actual rendering. |

The **local findings** panel covers the rules listed here. An independently generated **HL7 standards report** contributes profile and base-resource validation results. The packaged fixtures and review tools support testing and demonstration.

`npm run evaluate` tests three clean synthetic bundles and one independent mutation for each of six seeded rules per bundle. A hit requires both the expected rule ID and the exact Bundle field path. The current report records **18 of 18 seeded findings detected, zero unexpected findings, and three clean controls**. These measurements describe the seeded scenarios. The unit test suite also covers versioned and contained references, server namespaces, date boundaries, patient scoping, attachment handling and binding standards reports to the reviewed bundle.

See the [machine-readable evaluation](reports/validation-evaluation.json) and [browser checks](reports/browser-validation.md). Retina Desk was evaluated on synthetic records for portfolio demonstration. A clinical deployment requires separate integration, institutional review, and validation with representative data.

## Generate an HL7 standards report

The workflow uses Java 17 or later and the official HL7 FHIR Validator **6.10.4**, SHA-256 `1106b9d58f9e363e47bea7c4fc065841e5fc91fe9d062775c3bfdd212bd653cc`. It validates R4 **4.0.1** and loads **US Core 6.1.0** for declared profiles. The curated Patient resources explicitly declare the US Core Patient profile. [Pinned validator release](https://github.com/hapifhir/org.hl7.fhir.core/releases/tag/6.10.4) · [US Core 6.1.0](https://hl7.org/fhir/us/core/STU6.1/index.html)

Select **Restore unseeded demo**, then open **HL7 standards report** to inspect the bundled Isa report. The synthetic chart produced **11 errors, 295 warnings, and 138 informational findings** in the offline HL7 run. The missing US Core Patient identifier and undeclared Synthea extensions are examples of findings beyond the local rules. The same fixture produced zero local findings before fault seeding.

Set `RETINA_FHIR_JAR` to the downloaded JAR and `RETINA_FHIR_CACHE_HOME` to a directory you control. Prepare that cache once on a network-enabled workstation with a **synthetic fixture only**. The first run downloads the core, guide, and dependency packages to `.fhir/packages` under the chosen cache directory. This is the PowerShell form of the command.

```powershell
java "-Duser.home=$env:RETINA_FHIR_CACHE_HOME" "-Dfile.encoding=UTF-8" -Xmx3g -jar "$env:RETINA_FHIR_JAR" fixtures/isa.json -version 4.0.1 -ig 'hl7.fhir.us.core#6.1.0' -disable-default-resource-fetcher -tx n/a
npm run validate:fhir -- fixtures/isa.json isa-standards.json
```

The second command checks the JAR digest, disables HTTP and online terminology lookup, and writes a JSON report even when validation returns errors. A nonzero exit indicates reported errors or failure to run. To view your report, select the matching record and choose **HL7 standards report → Attach HL7 report**. A digest check prevents attaching a report for a different bundle, including the seeded copy of a clean demo. The viewer exports the validator's `OperationOutcome` with its local input-file metadata removed. Offline terminology coverage is limited to the packages in the cache.

## Source map and provenance

- `fhir.js` indexes Bundle resources, resolves references and handles attachment metadata.
- `validator.js` runs the supported rules and exports a FHIR `OperationOutcome`.
- `patient-links.js` checks patient identity and governs when a related study or attachment may be displayed. `standards.js` checks imported report provenance metadata and the bundle fingerprint.
- `timeline.js` assembles patient events, encounters and linked images.
- `app.js`, `styles.css` and `index.html` implement the workspace. `server.mjs` serves only the application and curated samples over loopback.
- `demo.js` defines deterministic fault mutations. `scripts/evaluate.mjs` calculates exact-path precision and recall for those checks.
- `.github/workflows/ci.yml` runs the unit tests, seeded evaluation, Chromium workflows and automated accessibility check. It uploads the standalone HTML and deploys a synthetic-only site to GitHub Pages after checks pass on `main`.
- `scripts/curate.mjs` regenerates the curated fixtures from source files. Pass a directory containing the original workshop filenames listed in `fixtures/index.json`.

The workshop source and modifications are recorded in `fixtures/NOTICE.md`. [Original NIH/MITRE project](https://github.com/NIH-NEI/fhir-for-research-smart-example/tree/d6cc14abc8df7420139f56db0e5ee45a90ef7c4a/synthetic_data/2024-05-workshop)

[FHIR R4 Bundle](https://hl7.org/fhir/R4/bundle.html) · [FHIR R4 validation](https://hl7.org/fhir/R4/validation.html) · [FHIR R4 OperationOutcome](https://hl7.org/fhir/R4/operationoutcome.html)
