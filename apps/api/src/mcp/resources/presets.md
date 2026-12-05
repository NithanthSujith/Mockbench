# Presets

A preset is a named, project-scoped list of rules that makes generated values look like your domain without editing every field. Enabled presets apply at publish (and in previews). A matching rule beats a field's `examples` and enum `values`, but never its `fixed`.

## A rule

Each rule has a `match` and **exactly one** of `value`, `values` or `pattern`.

```json
{ "match": { "key": "currency" }, "value": "INR" }
```

### `match`

Give at least one of these:

- `key`: the field name. `*` is a wildcard: `*_id` matches `user_id` and `order_id`.
- `path`: the field's position, `$` followed by `.key` segments and `[*]` for any array element, such as `$.address.city` or `$.orders[*].total`.
- `type`: a MockSchema node type, such as `email` or `integer`.

### Output

- `value`: one literal, used every time. Any JSON, including `null`, `0`, `false` and `""`.
- `values`: a non-empty pool, cycled by the field's position `n` in its array.
- `pattern`: a string template. `{n}` is the position, `{n:0N}` zero-pads it to N digits, and `{key}` is the field name.

## Which rule wins

The most specific match wins, whatever the list order: an exact `path` beats an exact `key`, which beats a `key` with `*`, which beats `type` alone. Adding `type` to a `key` or `path` match makes it more specific. On a tie, the preset with the higher `priority` wins, then the later rule.

## Examples

A list of rules, as `create_preset` and `update_preset` take it:

```json
[
  { "match": { "key": "role" }, "values": ["admin", "manager", "viewer"] },
  { "match": { "key": "currency" }, "value": "INR" },
  { "match": { "path": "$.address.city" }, "values": ["Ahmedabad", "Mumbai", "Bengaluru"] },
  { "match": { "key": "*_id", "type": "string" }, "pattern": "ID-{n:05}" }
]
```

Order numbers and pinned prices:

```json
[
  { "match": { "path": "$.orders[*].order_no" }, "pattern": "ORD-{n:04}" },
  { "match": { "key": "price", "type": "number" }, "values": [499, 999, 1499] },
  { "match": { "type": "email" }, "pattern": "{key}.{n}@alps.example" }
]
```

A preset holds at most 500 rules. A preset's `priority` is an integer; higher wins ties.
