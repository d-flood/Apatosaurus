# Collation progress uses unconfirmed attestations, not a per-collation reviewed flag

A collation has no separate reviewed status; preparation marks auto-assigned attestations as unconfirmed on variation units with more than one main reading, and a collation is settled when none remain.

- Reuses the existing unconfirmed-attestation mechanism so placing a later transcription naturally re-raises only the variation units it touched.
- Verses with no variation or only single-main-reading (orthographic or damage) variation units start with zero unconfirmed attestations and can be skipped during triage.
- Hand-collating a single verse leaves attestations confirmed because the scholar is already looking at it; the asymmetry with preparation is intentional.
- Rejected: a per-collation reviewed or status flag, because later placement could not reopen only the affected variation units and it would add a second progress concept to the TEI file.
