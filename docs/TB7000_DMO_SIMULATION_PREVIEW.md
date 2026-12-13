# TB 7000 October staged simulation of DMO prices

A simulation changes the price provenance, not the source quantities. Both
coal materials still need independently valid source inputs. Never infer a
missing Medium row is zero; the same-job native collector remains strict.
This candidate does not implement the Windows collector or start a job.

The checkbox is off by default and exists only for the exact October 2026
company 7000 Preview with its own staging database and isolated archive,
existing PREPARE role/pairing, and both the 7000 form and simulation flags
enabled. A worker needs `tb7000SimulatedDmoCapable:true` plus an exact typed
form scope and usual TB capabilities to claim it. No Production or company
2000 behavior changes.

The protected plan carries `simulationMode: SAP_LIVE_WITH_SIMULATED_DMO`.
The worker first sends a real `SAP_LIVE` capture and may not submit inactive
material evidence for a simulation. Both positive form prices are marked
`SIMULASI:` and the same-job form digest includes `provenance`. On resume,
the worker must make an independently marked `SIMULASI / BUKAN TB RESMI`
Excel workbook (visible reserved sheet `SIMULASI DMO` that also blocks
ordinary official imports), use the separate workbook SHA, echo `captureSha256` and
`inputsSha256`, and report mode `SAP_LIVE_WITH_SIMULATED_DMO` on workbook
prepare and completion. The application never relabels it as live-only.

The resulting private Excel is named explicitly as simulation. It has no
official compare, replace, acceptance, revision-source, finalization or
compact-download path. A successful simulation is not confirmation of
official pricing or complete SAP extraction for other periods.
