# Draft, publish, deploy, and how a mock answers

## The three stages

1. **Draft.** Routes (method + path, such as `GET /users/:id`) and their response cases are the draft. Editing them never changes what a consumer receives.
2. **Publish.** `publish_version` validates every case, then freezes the draft into an immutable version (`v1`, `v2`, … or your own label). Values are generated ("baked") at this moment unless the project is in `random` mode. A schema error fails the whole publish with `422`; nothing is half-published. Publishing changes nothing that consumers see.
3. **Deploy.** `deploy_version` makes one version live at `<mockBaseUrl>/<route path>`, for everyone on the network, with no restart. Rollback is a deploy of an older version. **Ask the user before every deploy.**

## Calling a mock

`<METHOD> <mockBaseUrl><path>`, for example `GET http://legion-pc.local:8080/mock/demo/users/1`. Paths match case-insensitively on static segments, ignore a trailing slash and the query string, and `:param` matches one segment. A static segment beats a param (`/users/me` over `/users/:id`).

### Which case answers

The first selector present wins. If a selector is present but matches nothing, the answer is `400 case_not_found`, which lists the case names; it never falls through to the next selector.

1. Request header `X-Mock-Case`: a case id, or a case name (trimmed, case-insensitive).
2. Query parameter `__case`: the same as above.
3. Request header `X-Mock-Status`: the first case with that status code.
4. Otherwise: the route's default case.

### The response

- Status: the case's `statusCode`. Body: the generated JSON, keys in field order.
- A `204` case sends **no body**, whatever its schema.
- `Content-Type: application/json; charset=utf-8` unless the case sets its own.
- Every mock response carries `X-Mock-Version`, `X-Mock-Route` and `X-Mock-Case`.
- Errors from the mock server itself (not your cases) carry `X-Mock-Error: true`: `404 project_not_found`, `503 project_not_published` (nothing deployed yet), `404 route_not_found` (lists the routes), `400 case_not_found`.

## Project settings

| Setting          | Values                                        | Effect                                                                                                                                                                                                |
| ---------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`           | `deterministic` (default), `seeded`, `random` | `deterministic`: legible values such as `name-1`. `seeded`: realistic-looking values that never change. `random`: new values on every request, so it disables baking and makes consumers' tests flaky |
| `indexing`       | `local` (default), `path`                     | How nested arrays number their values; see `mockbench://docs/mock-schema`                                                                                                                             |
| `cors`           | `*` (default), `off`                          | `*` lets browser apps on any origin call the mocks; `off` sends no CORS headers                                                                                                                       |
| `defaultDelayMs` | 0–10000                                       | Delay before every response; a case's own `delayMs` overrides it                                                                                                                                      |

Settings are frozen into each version, so a change takes effect at the next publish and deploy.
