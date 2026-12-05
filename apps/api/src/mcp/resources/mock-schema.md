# MockSchema reference

MockSchema describes the body of a response case. It is a generation language, not JSON Schema: fields are an ordered list (the output keeps that order), and types such as `email` are first-class.

Usually you should not write it by hand: give `example` (a sample JSON body) and Mockbench infers the schema. Write it by hand for what an example cannot express: enums, array counts, pinned values and shared components.

## Envelope

```json
{
  "version": 1,
  "components": {},
  "root": {
    "type": "object",
    "fields": [
      { "key": "id", "node": { "type": "uuid" } },
      { "key": "email", "node": { "type": "email" } },
      { "key": "tags", "node": { "type": "array", "count": 2, "items": { "type": "string" } } }
    ]
  }
}
```

`version` is always `1`. `root` may be any node type, so a bare array body is valid.

## Node types

Values come from `f(key, type, n)`, where `n` is the 1-based position in the nearest enclosing array (1 outside arrays). The output is legible on purpose, such as `role-1`.

| `type`     | Extra attributes                                    | Generates at position `n`                        |
| ---------- | --------------------------------------------------- | ------------------------------------------------ |
| `string`   | —                                                   | `"<key>-<n>"`                                    |
| `number`   | `min`, `max`                                        | `n + 0.5`, offset from `min`                     |
| `integer`  | `min`, `max`                                        | counts up from `min` (default 1), stops at `max` |
| `boolean`  | —                                                   | `true` when `n` is odd                           |
| `null`     | —                                                   | `null`                                           |
| `email`    | —                                                   | `"<key>-<n>@example.com"`                        |
| `uuid`     | —                                                   | a stable UUID v5                                 |
| `url`      | —                                                   | `"https://example.com/<key>-<n>"`                |
| `phone`    | —                                                   | a +91 number in a reserved test range            |
| `date`     | —                                                   | `"YYYY-MM-DD"`, a base date plus `n` days        |
| `datetime` | —                                                   | ISO 8601 with an offset                          |
| `enum`     | `values` (1–200 strings, numbers or booleans)       | `values[(n - 1) mod length]`                     |
| `object`   | `fields`: ordered `{ key, node }` entries           | a nested object                                  |
| `array`    | `items` (a node), `count` (default 3, at most 1000) | a list                                           |
| `ref`      | `name`                                              | whatever the named component generates           |

## Attributes on every node

- `fixed`: a literal that always wins. Presence of the key decides, so `""`, `0`, `false` and `null` are valid pins.
- `examples`: a pool of values, cycled by `n`.
- `nullable`: documentary only; generation never emits `null` because of it. Use `fixed: null` to force one.
- `description`: free text.

A value comes from the first of these that applies: `fixed`, a matching preset rule (`mockbench://docs/presets`), `examples`, enum `values`, then the type rule above.

## Components and `ref`

Components are project-level: `update_project` sets them, and every case in the project can use them. A `{ "type": "ref", "name": "User" }` node generates whatever `components.User` generates, so a shape defined once can serve `GET /users`, `GET /users/:id` and `POST /users`. Names match `^[A-Za-z][A-Za-z0-9_]{0,63}$`, at most 100 per project. A ref to a missing component is `unknown_ref`, and a component that refers to itself is `ref_cycle`.

## Limits

- Depth: at most 10 levels.
- Nodes: at most 2,000 in a schema.
- Arrays: `count` at most 1,000, and at most 50,000 generated leaves per response, counting nested arrays.
- Keys: non-empty, at most 200 characters, unique among siblings.

A publish that breaks any rule fails as a whole with `422`. `details` names each case and the issue codes, such as `duplicate_key`, `depth_exceeded` or `missing_items`.

## Unknown keys

Unknown keys on a node are preserved and ignored. `source` is reserved for request-derived values and does nothing yet.

## Nested arrays

With the project setting `indexing: "local"` (the default), an array inside an array element starts again at 1: `users[2].tags` gives `tags-1`, `tags-2`. With `indexing: "path"` it gives `users-2-tags-1`, `users-2-tags-2`.
