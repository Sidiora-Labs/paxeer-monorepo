# Metadata health answers

The health listener that runs beside the TLS listener answers `GET /health/build` without a key, with the commit the binary was built from (`unknown` when none was linked).
