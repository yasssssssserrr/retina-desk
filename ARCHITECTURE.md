# Retina Desk architecture

```mermaid
flowchart LR
    F[Local FHIR Bundle] --> B[Browser memory]
    B --> I[Bundle identity index]
    I --> C[Patient and attachment checks]
    C --> V[Patient timeline and image preview]
    C --> Q[Local findings and OperationOutcome]
    S[Local pinned HL7 validator] --> R[Standards OperationOutcome]
    F --> S
    R --> H[Bundle fingerprint check in browser]
    B --> H
    H --> U[Standards findings]
```

## Trust boundaries

- The loopback server distributes static application assets and synthetic fixtures. Bundles imported interactively stay in browser memory. **Clear imports** removes the imported bundles, linked image data and their attached reports from the workspace. Explicit file downloads are managed by the operator.
- The patient timeline resolves references within the selected Bundle. It uses the canonical full URL when present to distinguish matching IDs on different FHIR servers. An explicit unresolved patient or a conflicting study, encounter or Binary security context suppresses the affected preview. Findings are visible in the Bundle-level review. The Bundle audit is intended for a user authorized to inspect the whole imported package.
- The optional Java validator is run as a separate local command. Its executable and FHIR/IG versions are pinned. The report command disables HTTP access, the default resource fetcher and online terminology validation. The app matches reports against SHA-256 of the parsed Bundle serialized as JSON. This establishes bundle correspondence. Trust in a report's publisher comes from the operator's process.
- The offline artifact uses hashes in its Content Security Policy. The loopback server uses an asset allowlist and separate restrictive headers. No application endpoint accepts patient data.

## Deployment and recovery

Use the versioned offline file or `npm start` for synthetic demonstrations. The release workflow checks a clean install, runs tests, and uploads a static build as a CI artifact. Retain the previous verified offline build for rollback. The local `/healthz` route reports process availability and contains no record data.

A clinical pilot needs a named integration and institutional approval. Start with one read-only SMART-on-FHIR sandbox and patient-scoped access. Before live use, test changes of patient context and failed authorization, enforce access on the data-serving side, and agree on controlled exports, audit access and data handling. Have an informaticist review missed findings and false alarms on approved representative data. [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/app-launch.html)
