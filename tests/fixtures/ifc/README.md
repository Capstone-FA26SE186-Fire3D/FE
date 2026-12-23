# Review 3 browser fixture

`review3-one-stair.ifc` is synthetic test data derived from the AI owner's local IfcOpenShell 0.8.5 fixture. The ungrouped `#213` flight was removed; no relationship referenced it. The header filename was replaced with a generic synthetic filename.

Independent STEP oracle: 1 IfcStair (`#174`), 2 IfcStairFlight (`#211`, `#212`), linked by IfcRelAggregates `#214`; 1 IfcRamp (`#217`), 1 IfcRampFlight (`#218`), 4 IfcBuildingStorey, 2 IfcSpace and 3 IfcDoor. Doors are candidates and spaces are spaces, without confirmed-exit meaning.

The browser test loads the actual IFC through web-ifc and checks the visible stair total and separate flight counts. This fixture is not an authorized real building or human-reviewed physical ground truth.
