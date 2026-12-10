# Synthetic demo data attribution

Copyright 2024 The MITRE Corporation. Original workshop materials are distributed under the Apache License, Version 2.0. MITRE approved them for public release under Case #24-0169. See LICENSE-MITRE.txt for the license text.

Source repository: https://github.com/NIH-NEI/fhir-for-research-smart-example

Source revision: d6cc14abc8df7420139f56db0e5ee45a90ef7c4a

Modified for Retina Desk. The three fixtures were reduced to four linked-imaging encounters per patient and their ophthalmology resources, converted to collection Bundles, and stripped of selected administrative fields and generated narratives. Source resource IDs, eye measurements, study references and embedded image bytes were retained for the selected resources. A versioned US Core Patient profile was declared for the standards-validation exercise. `index.json` identifies the original filenames. The app optionally applies named fault mutations to copies in memory.
