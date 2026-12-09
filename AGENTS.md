# Rapid iteration validation

Until the user explicitly asks to restore them, do not run unit or regression test suites locally or in CI. Use visual inspection and basic interactive functionality checks for requested changes. Production builds and type checking are allowed. Keep the existing suites available; the Pages workflow temporarily skips them using `RUN_TESTS: 'false'`.
