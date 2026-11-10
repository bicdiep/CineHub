# Shared front-end code

- `api/` - typed HTTP client and API response handling.
- `components/` - UI components reused across multiple features.
- `types/` - shared front-end types that do not belong to one feature.
- `utils/` - small framework-independent helpers.

Feature-specific code belongs in `src/features/` instead of being placed here.
