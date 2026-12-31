# InferRun result archives

Apply the Prisma migration before starting the API. Upload an InferRun v1 result.zip with a JWT and a multipart field named `file` to `POST /api/inferrun/archives`. The API returns the SHA-256 digest, original model, result code, point count and creation time. Identical bytes from the same account are idempotent. `GET /api/inferrun/archives` lists the latest 100 for that account. `GET /api/inferrun/archives/{sha256}` downloads the original ZIP as an attachment. Account deletion cascades.

The upload limit is 16 MiB, with up to 80 flat entries, 64 MiB declared uncompressed and 8 MB per parsed JSON file. The importer checks manifest digests, plan correspondence, request counts and reported gates. It stores the producer's claims and does not authenticate the producer or recompute performance. Never render embedded HTML in the application origin. The acceptance laboratory summary is a separate artifact.
